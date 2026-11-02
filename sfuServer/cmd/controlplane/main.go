package main

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
	"whip-server/pkg/controlauth"

	bootstrap "whip-server/deploy"
	"whip-server/internal/autoscaler"
	"whip-server/internal/provider/scaleway"
	"whip-server/pkg/controlplane"
)

func main() {
	log.Println("=== Control Plane Starting ===")

	// Configuration from environment
	port := getEnv("CONTROL_PLANE_PORT", "8090")
	// Separate listener so /metrics never goes through the public ingress.
	metricsPort := getEnv("METRICS_PORT", "9464")
	maxFanout := 5            // Maximum children per SFU node
	rebalanceThreshold := 0.8 // 80% CPU/Memory triggers rebalance consideration

	// Create control plane instance
	cp := controlplane.NewControlPlane(maxFanout, rebalanceThreshold)
	if err := cp.SetPublicURL(os.Getenv("SFU_CONTROL_PLANE_URL")); err != nil {
		log.Fatalf("[CP] invalid public URL: %v", err)
	}

	// Enable on-demand SFU autoscaling when Scaleway credentials are present.
	// Without them the control-plane behaves as before (hard-fails room creation
	// when no SFU is registered).
	prov, err := wireAutoscaler(cp)
	if err != nil {
		log.Printf("[CP] on-demand autoscaler disabled: %v", err)
	}
	go serveMetrics(":"+metricsPort, cp, prov)

	// Register HTTP handlers with CORS middleware. With SFU_CONTROL_TOKEN set, the internal
	// endpoints (workers, backend, recorder) require it; browsers and OBS use the others.
	if controlauth.Enabled() {
		log.Println("[CP] internal endpoints protected by SFU_CONTROL_TOKEN")
	} else {
		log.Println("[CP] WARNING: SFU_CONTROL_TOKEN is empty, internal endpoints are open (development only)")
	}
	http.HandleFunc("/health", corsMiddleware(handleHealth))
	http.HandleFunc("/control/register_sfu", corsMiddleware(controlauth.Require(cp.HandleRegisterSFU)))
	http.HandleFunc("/control/heartbeat", corsMiddleware(controlauth.Require(cp.HandleHeartbeat)))
	http.HandleFunc("/control/join_host", corsMiddleware(controlauth.Require(cp.HandleJoinHost)))
	http.HandleFunc("/control/join_viewer", corsMiddleware(controlauth.Require(cp.HandleJoinViewer)))
	http.HandleFunc("/control/topology", corsMiddleware(controlauth.Require(cp.HandleGetTopology)))
	http.HandleFunc("/control/operator_status", corsMiddleware(controlauth.Require(cp.HandleOperatorStatus)))
	http.HandleFunc("/room/create", corsMiddleware(controlauth.Require(cp.HandleCreateRoom)))
	http.HandleFunc("/room/exists", corsMiddleware(cp.HandleRoomExists))
	http.HandleFunc("/room/status", corsMiddleware(cp.HandleRoomStatus)) // Poll provisioning -> ready/failed
	http.HandleFunc("/room/viewers", corsMiddleware(cp.HandleRoomViewerCount))
	http.HandleFunc("/whip", corsMiddleware(cp.HandleWHIP))                              // Proxy WHIP to ingestion SFU
	http.HandleFunc("/viewer", corsMiddleware(cp.HandleViewer))                          // Proxy viewer to optimal SFU
	http.HandleFunc("/recorder", corsMiddleware(controlauth.Require(cp.HandleRecorder))) // Return ingestion SFU for recorder
	http.HandleFunc("/stream-status", corsMiddleware(cp.HandleStreamStatus))             // Check stream status
	http.HandleFunc("/whip/resource/", corsMiddleware(cp.HandleWHIPResource))            // Terminate a WHIP publishing session

	log.Printf("Control Plane listening on :%s", port)
	log.Printf("Configuration: maxFanout=%d, rebalanceThreshold=%.2f", maxFanout, rebalanceThreshold)

	if err := http.ListenAndServe(":"+port, nil); err != nil {
		log.Fatalf("Server failed: %v", err)
	}
}

// corsMiddleware adds CORS headers to all responses
func corsMiddleware(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		w.Header().Set("Access-Control-Expose-Headers", "Location, Link")

		// Handle preflight requests
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusOK)
			return
		}

		next(w, r)
	}
}

// serveMetrics exposes the SFU load reported by heartbeats and, when the
// autoscaler is enabled, its lifecycle metrics, in Prometheus text format.
func serveMetrics(addr string, cp *controlplane.ControlPlane, prov *autoscaler.Provisioner) {
	mux := http.NewServeMux()
	mux.HandleFunc("/metrics", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "Only GET is supported", http.StatusMethodNotAllowed)
			return
		}
		w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
		cp.WritePrometheus(w)
		if prov != nil {
			prov.WritePrometheus(w)
		}
	})
	log.Printf("Metrics listening on %s", addr)
	if err := http.ListenAndServe(addr, mux); err != nil {
		log.Fatalf("Metrics server failed: %v", err)
	}
}

func handleHealth(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	w.Write([]byte(`{"status":"ok"}`))
}

func getEnv(key, defaultValue string) string {
	value := os.Getenv(key)
	if value == "" {
		return defaultValue
	}
	return value
}

// wireAutoscaler builds the Scaleway-backed autoscaler from environment/secret
// config and attaches it to the control-plane, sharing the control-plane's
// lifecycle store. It also starts the background startup-timeout reaper and the
// reconcile/orphan-cleanup janitor. Returns an error (autoscaler stays off) when
// credentials or the store are unavailable.
//
// ponytail: config straight from env for now; task 7.4 moves the secret values
// to injected Kubernetes Secrets, but the read sites stay the same.
func wireAutoscaler(cp *controlplane.ControlPlane) (*autoscaler.Provisioner, error) {
	if os.Getenv("SCW_ACCESS_KEY") == "" {
		return nil, fmt.Errorf("SCW_ACCESS_KEY not set")
	}
	store := cp.LifecycleStore()
	if store == nil {
		return nil, fmt.Errorf("lifecycle store unavailable; refusing to run autoscaler without durable worker records")
	}

	adapter, err := scaleway.New(scaleway.Config{
		AccessKey:       os.Getenv("SCW_ACCESS_KEY"),
		SecretKey:       os.Getenv("SCW_SECRET_KEY"),
		ProjectID:       os.Getenv("SCW_DEFAULT_PROJECT_ID"),
		Zone:            getEnv("SCW_DEFAULT_ZONE", "fr-par-1"),
		CommercialType:  getEnv("SFU_WORKER_TYPE", "DEV1-S"),
		ImageID:         os.Getenv("SFU_WORKER_IMAGE_ID"),
		SecurityGroupID: os.Getenv("SFU_WORKER_SECURITY_GROUP_ID"),
	})
	if err != nil {
		return nil, err
	}

	workerBootstrap := bootstrap.WorkerConfig{
		ImageTag:         os.Getenv("SFU_IMAGE_TAG"),
		ControlPlaneURL:  firstNonEmpty(os.Getenv("SFU_CONTROL_PLANE_URL"), os.Getenv("CONTROL_PLANE_URL")),
		Registry:         os.Getenv("SFU_REGISTRY"),
		RegistryUser:     os.Getenv("SFU_REGISTRY_USERNAME"),
		RegistryPass:     os.Getenv("SFU_REGISTRY_PASSWORD"),
		SFUPort:          getEnv("SFU_WORKER_PORT", "8090"),
		ICERelayOnly:     envBool("ICE_RELAY_ONLY", true),
		EnableICETCP:     envBool("ENABLE_ICE_TCP", false),
		ICEUDPPortMin:    os.Getenv("ICE_UDP_PORT_MIN"),
		ICEUDPPortMax:    os.Getenv("ICE_UDP_PORT_MAX"),
		STUNServers:      os.Getenv("STUN_SERVERS"),
		TURNServer:       os.Getenv("TURN_SERVER"),
		TURNUsername:     os.Getenv("TURN_USERNAME"),
		TURNPassword:     os.Getenv("TURN_PASSWORD"),
		BackendURL:       os.Getenv("BACKEND_URL"),
		WebhookSecret:    os.Getenv("SFU_WEBHOOK_SECRET"),
		RecorderImageTag: os.Getenv("SFU_RECORDER_IMAGE_TAG"),
		RecordingSecret:  os.Getenv("RECORDING_SHARED_SECRET"),
		RecorderPort:     os.Getenv("SFU_RECORDER_PORT"),
		ControlToken:     controlauth.Token(),
		Environment:      os.Getenv("DEPLOYMENT_ENVIRONMENT"),
		LokiURL:          os.Getenv("SFU_LOKI_URL"),
		LokiUsername:     os.Getenv("SFU_LOKI_USERNAME"),
		LokiPassword:     os.Getenv("SFU_LOKI_PASSWORD"),
	}
	if err := workerBootstrap.Validate(); err != nil {
		return nil, fmt.Errorf("worker bootstrap config: %w", err)
	}

	maxWorkers := 1
	if v, err := strconv.Atoi(os.Getenv("SFU_MAX_WORKERS")); err == nil && v > 0 {
		maxWorkers = v
	}
	prov := autoscaler.New(store, adapter, autoscaler.Config{
		MaxWorkers: maxWorkers,
		ImageTag:   workerBootstrap.ImageTag,
		ManagedTag: getEnv("SFU_MANAGED_TAG", "sfu-worker"),
		RenderUserData: func(sfuID, roomID string) string {
			return workerBootstrap.Render(sfuID, roomID)
		},
	})
	cp.SetProvisioner(prov)
	if workerBootstrap.RecorderImageTag != "" {
		cp.SetRecorder(workerBootstrap.RecorderPortOrDefault(), workerBootstrap.RecordingSecret)
	}

	ctx := context.Background()
	go prov.Run(ctx) // startup-timeout reaping (task 4.3)
	go janitor(ctx, prov)

	log.Printf("[CP] on-demand SFU autoscaler enabled (max_workers=%d)", maxWorkers)
	return prov, nil
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if value != "" {
			return value
		}
	}
	return ""
}

func envBool(key string, defaultValue bool) bool {
	value := strings.TrimSpace(os.Getenv(key))
	if value == "" {
		return defaultValue
	}
	parsed, err := strconv.ParseBool(value)
	if err != nil {
		return defaultValue
	}
	return parsed
}

// janitor periodically reconciles worker records against the cloud and cleans up
// aged orphans (tasks 4.4/4.5).
func janitor(ctx context.Context, prov *autoscaler.Provisioner) {
	t := time.NewTicker(5 * time.Minute)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			if n, err := prov.CleanupOrphans(ctx); err != nil {
				log.Printf("[CP] reconcile/orphan-cleanup: %v", err)
			} else if n > 0 {
				log.Printf("[CP] orphan cleanup removed %d resource(s)", n)
			}
		}
	}
}

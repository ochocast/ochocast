import RevertVideoButton from '../videoEdit/RevertVideoButton';
import { formatTime } from '../videoEdit/editorState';
// videoMedia.tsx
import React, { useEffect, useMemo, useState, FC, useRef } from 'react';
import styles from './videoMedia.module.css';
import ReactMarkdown from 'react-markdown';
import { default as _ReactPlayer } from 'react-player/lazy';
import { ReactPlayerProps } from 'react-player/types/lib';
import {
  createComment,
  getComments,
  getLikedComments,
  getMedia,
  getSubtitle,
  getUsers,
  getVideo,
  getVideoSuggestions,
  incrementVideoViews,
} from '../../utils/api';
import { renewSession } from '../../utils/session';
import { useAuth } from 'react-oidc-context';
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { CommentObject, User, Video } from '../../utils/VideoProperties';
import NotFoundPage from '../notFound/notFound';
import LoadingCircle from '../../components/ReworkComponents/LoadingCircle/LoadingCircle';
import Tag from '../../components/ReworkComponents/generic/Tag/Tag';
import ProfileDescription, {
  ProfileDescriptionState,
} from '../../components/ReworkComponents/profil/ProfileDescription/ProfileDescription';
import FavorisFilterNotSelected from '../../assets/FavorisFilterNotSelected.svg';
import FavorisFilterSelected from '../../assets/FavorisFilterSelected.svg';
import {
  addToFavorites,
  removeFromFavorites,
  isVideoFavorite,
} from '../../utils/api';
import Button, {
  ButtonType,
} from '../../components/ReworkComponents/generic/Button/Button';
import { useTranslation } from 'react-i18next';
import Commentary, {
  CommentaryDescriptionState,
} from '../../components/ReworkComponents/video/Comments/Commentary/Commentary';
import CommentReplyPanel from '../../components/ReworkComponents/video/Comments/Commentary/CommentReplyPanel';
import CommentBar from '../../components/ReworkComponents/video/Comments/CommentBar/CommentBar';
import Thumbnail from '../../components/ReworkComponents/video/Thumbnail/Thumbnail';
import { Root, RootContent } from 'mdast';
import CopyButtonIcon from '../../assets/copy.svg';
import Toast from '../../components/ReworkComponents/generic/Toast/Toast';
import { formatTimestamp } from '../../utils/formatTimestamp';
import { parseStartTime } from './parseStartTime';
import PassageStrip, {
  StripPassage,
} from '../../components/video/PassageStrip';
import TranscriptPanel from '../../components/video/TranscriptPanel';

const ReactPlayer = _ReactPlayer as unknown as React.FC<ReactPlayerProps>;

const START_BANNER_MS = 4500;

const TOUCH_QUERY = '(pointer: coarse)';

const PERSONA_IMAGE = '/branding/persona.png';

interface HlsLevel {
  height?: number;
  name?: string;
}

interface HlsPlayer {
  levels: HlsLevel[];
  currentLevel: number;
  loadLevel: number;
  nextLevel: number;
  autoLevelEnabled: boolean;
}

interface QualityOption {
  level: number;
  label: string;
}

// apisauce never throws: an error page or body must not become page state.
type ApiResponse = { ok?: boolean; data?: unknown } | undefined;
const firstVideo = (response: ApiResponse): Video | undefined =>
  response?.ok && Array.isArray(response.data) ? response.data[0] : undefined;
const urlOf = (response: ApiResponse): string | null =>
  response?.ok && typeof response.data === 'string' && response.data
    ? response.data
    : null;

// An upload is polled every 3 s while it transcodes. Once it is ready, its
// media and subtitle reads get spaced retries (6, 12, 24 and 48 s) before the
// page offers a reload: an expired session would fail them forever.
const TRANSCODING_POLL_MS = 3000;
const READY_READ_ATTEMPTS = 5;

const sortCommentsByLikes = (comments: CommentObject[]): CommentObject[] => {
  const parentComments = comments.filter((c) => c.parentid === null);
  const childComments = comments.filter((c) => c.parentid !== null);

  parentComments.sort((a, b) => {
    const likesA = a.likes || 0;
    const likesB = b.likes || 0;

    if (likesB !== likesA) return likesB - likesA;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });

  return [...parentComments, ...childComments];
};

const removeH1 = () => {
  return (tree: Root) => {
    if (!tree || !tree.children) return;
    tree.children = tree.children.filter(
      (node: RootContent) => !(node.type === 'heading' && node.depth === 1),
    );
  };
};

// Module scope: the page renders twice a second while the video plays.
const REMARK_PLUGINS = [removeH1()];

const VideoMedia: FC = () => {
  const { t } = useTranslation();
  const [replyPanelOpen, setReplyPanelOpen] = useState(false);
  const [parentCommentId, setParentCommentId] = useState<string | null>(null);
  const [activeParent, setActiveParent] = useState<CommentObject | null>(null);
  const [conversations, setConversations] = useState<{
    [key: string]: Array<{
      id?: string;
      sender: string;
      content: string;
      avatar?: string;
      created_at?: Date;
      email?: string;
      likes?: number;
      isLiked?: boolean;
    }>;
  }>({});

  const { videoId } = useParams();
  // Arriving from the search results: `t` is the start of the passage that
  // was clicked, `q` the words that were searched.
  const [searchParams] = useSearchParams();
  const startParam = searchParams.get('t');
  const searchQuery = searchParams.get('q')?.trim() ?? '';
  const [url, setUrl] = useState<string>('');
  const [subtitleUrl, setSubtitleUrl] = useState<string | null>(null);
  const [video, setVideo] = useState<Video>();
  const [suggestedVideos, setSuggestedVideos] = useState<Video[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  // A failed load (an error page, the network) offers a retry: only an empty
  // answer means that the video does not exist.
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [commentaryList, setCommentaryList] = useState<CommentObject[]>([]);
  const navigate = useNavigate();
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const currentUserIdForData = JSON.parse(
    localStorage.getItem('backendUser') || 'null',
  )?.id;

  const location = useLocation();
  // Read through a ref: a token renewal must not reload the whole page.
  const auth = useAuth();
  const authRef = useRef(auth);
  authRef.current = auth;
  const [isFavorite, setIsFavorite] = useState<boolean>(false);
  const [toast, setToast] = useState<{
    message: string;
    type?: 'success' | 'error' | 'info';
  } | null>(null);

  useEffect(() => {
    if (location.state?.toast) {
      setToast(location.state.toast);
      navigate(location.pathname, { replace: true, state: {} });
    }
    const timer = setTimeout(() => setToast(null), 2000);

    return () => clearTimeout(timer);
  }, [location.state, navigate, location.pathname]);

  const currentVideoId = video?.id;

  useEffect(() => {
    const checkFavorite = async () => {
      try {
        if (currentVideoId) {
          const fav = await isVideoFavorite(currentVideoId);
          setIsFavorite(!!fav);
        }
      } catch (err) {
        console.error('Error checking favorite status', err);
      }
    };
    checkFavorite();
  }, [currentVideoId]);

  useEffect(() => {
    const incrementViews = async () => {
      try {
        if (currentVideoId) {
          const viewedVideosKey = 'viewedVideos';
          const viewedVideos = JSON.parse(
            sessionStorage.getItem(viewedVideosKey) || '[]',
          );

          if (!viewedVideos.includes(currentVideoId)) {
            const result = await incrementVideoViews(currentVideoId);
            viewedVideos.push(currentVideoId);
            sessionStorage.setItem(
              viewedVideosKey,
              JSON.stringify(viewedVideos),
            );

            if (result?.data) {
              setVideo((prevVideo) =>
                prevVideo
                  ? { ...prevVideo, views: result.data.views }
                  : prevVideo,
              );
            }

            const suggestionsRes = await getVideoSuggestions(currentVideoId);
            if (suggestionsRes) {
              setSuggestedVideos(suggestionsRes.data.slice(0, 3));
            }
          }
        }
      } catch (err) {
        console.error('Error incrementing video views', err);
      }
    };
    incrementViews();
  }, [currentVideoId]);

  const toggleFavorite = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      if (!video || !video.id) return;
      if (isFavorite) {
        await removeFromFavorites(video.id);
        setIsFavorite(false);
      } else {
        await addToFavorites(video.id);
        setIsFavorite(true);
      }
    } catch (err) {
      console.error('Failed to toggle favorite', err);
    }
  };

  const playerRef = useRef<_ReactPlayer | null>(null);
  const suggestionsRef = useRef<HTMLDivElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [showEndScreen, setShowEndScreen] = useState(false);
  const [qualityOptions, setQualityOptions] = useState<QualityOption[]>([]);
  const [selectedQuality, setSelectedQuality] = useState(-1);
  // The video already positioned at `t`: the player is ready again after a
  // quality switch or a reload of the media, which must not seek again.
  const positionedVideoId = useRef<string | null>(null);
  const [startBanner, setStartBanner] = useState<number | null>(null);
  // Playback position shared by the strip and the transcript panel.
  const [currentTime, setCurrentTime] = useState(0);
  const [playerDuration, setPlayerDuration] = useState(0);
  const [passages, setPassages] = useState<StripPassage[]>([]);
  // No hover on a touch screen: the markers get bigger hit areas.
  const [isTouch, setIsTouch] = useState(
    () =>
      typeof window.matchMedia === 'function' &&
      Boolean(window.matchMedia(TOUCH_QUERY)?.matches),
  );

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(TOUCH_QUERY);
    if (!query) return;
    const update = () => setIsTouch(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);

  // Another video starts from the beginning, without the passages and the
  // banner of the previous one.
  useEffect(() => {
    setCurrentTime(0);
    setPlayerDuration(0);
    setPassages([]);
    setStartBanner(null);
  }, [videoId]);

  // The strip, the panel and the arrival at `t` all go through here: the
  // video moves and the panel line follows at once, even while paused.
  const handleSeek = (seconds: number) => {
    playerRef.current?.seekTo(seconds, 'seconds');
    setCurrentTime(seconds);
  };

  useEffect(() => {
    if (startBanner === null) return;
    const timer = setTimeout(() => setStartBanner(null), START_BANNER_MS);
    return () => clearTimeout(timer);
  }, [startBanner]);

  const handlePlayerReady = (player: _ReactPlayer) => {
    if (positionedVideoId.current !== videoId) {
      positionedVideoId.current = videoId ?? null;
      const start = parseStartTime(
        video?.edited && searchQuery ? null : startParam,
        player.getDuration() ||
          video?.renderedDuration ||
          video?.duration ||
          null,
      );
      if (start !== null) {
        // No autoplay: browsers block it with sound.
        player.seekTo(start, 'seconds');
        setCurrentTime(start);
        if (searchQuery) setStartBanner(start);
      }
    }

    const hls = player.getInternalPlayer('hls') as HlsPlayer | null;
    if (hls?.levels?.length) {
      setQualityOptions(
        hls.levels.map((level, index) => ({
          level: index,
          label:
            level.name ||
            (level.height ? `${level.height}p` : `Qualité ${index + 1}`),
        })),
      );
      setSelectedQuality(hls.autoLevelEnabled ? -1 : hls.currentLevel);
    } else {
      setQualityOptions([]);
      setSelectedQuality(-1);
    }

    if (subtitleUrl) {
      const videoElement = player.getInternalPlayer();
      if (videoElement?.textTracks) {
        setTimeout(() => {
          for (let i = 0; i < videoElement.textTracks.length; i++) {
            const track = videoElement.textTracks[i];
            console.log('Track', i, ':', track.kind, track.label, track.mode);
          }
        }, 1000);
      }
    }
  };

  const handleQualityChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const level = Number(event.target.value);
    const hls = playerRef.current?.getInternalPlayer('hls') as HlsPlayer | null;
    if (!hls) return;

    hls.loadLevel = level;
    hls.nextLevel = level;
    setSelectedQuality(level);
  };

  useEffect(() => {
    const fetchData = async () => {
      setIsLoading(true);
      setLoadFailed(false);

      const backendUser = JSON.parse(
        localStorage.getItem('backendUser') || 'null',
      );

      const userResponse = await getUsers();
      const users: User[] = userResponse?.data?.users || [];
      const user = backendUser
        ? users.find((u) => u.id === backendUser.id)
        : null;
      setCurrentUser(user || null);

      const [videoRes, mediaRes, subtitleRes, commentsRes, likedCommentsRes] =
        await Promise.all([
          getVideo(videoId),
          getMedia(videoId),
          getSubtitle(videoId),
          getComments(videoId),
          getLikedComments(),
        ]);

      if (!videoRes?.ok || !Array.isArray(videoRes.data)) {
        setVideo(undefined);
        setLoadFailed(true);
        setIsLoading(false);
        return;
      }
      // An unknown video ends on the not-found page.
      const currentVideo = firstVideo(videoRes);

      // A ready video always has a media URL. A failed read (an expired
      // session answers 401) is retried once with a renewed token, then the
      // page offers a reload instead of an empty player.
      let mediaUrl = urlOf(mediaRes);
      if (!mediaUrl && currentVideo?.transcoding_status === 'ready') {
        if (await renewSession(() => authRef.current.signinSilent()))
          mediaUrl = urlOf(await getMedia(videoId));
        if (!mediaUrl) {
          setVideo(currentVideo);
          setLoadFailed(true);
          setIsLoading(false);
          return;
        }
      }

      setVideo(currentVideo);
      if (currentVideo) {
        const suggestionsRes = await getVideoSuggestions(currentVideo.id);
        if (suggestionsRes?.ok && Array.isArray(suggestionsRes.data))
          setSuggestedVideos(suggestionsRes.data.slice(0, 3));
      }

      // A pending upload has no media yet: its poll below sets it.
      setUrl(mediaUrl ?? '');

      // Without a subtitle URL, the transcript poll below can start.
      setSubtitleUrl(currentVideo?.edited ? null : urlOf(subtitleRes));

      const comments: CommentObject[] = Array.isArray(commentsRes?.data)
        ? commentsRes.data
        : [];
      const likedComments = Array.isArray(likedCommentsRes?.data)
        ? likedCommentsRes.data
        : [];
      const likedCommentIds = new Set(
        likedComments.map((c: CommentObject) => c.id),
      );
      setCommentaryList(
        sortCommentsByLikes(
          comments.map((comment) => ({
            ...comment,
            isLiked: likedCommentIds.has(comment.id),
          })),
        ),
      );

      setIsLoading(false);
    };

    fetchData();
    window.scrollTo(0, 0);
  }, [currentUserIdForData, videoId, reloads]);

  useEffect(() => {
    if (video?.transcoding_status !== 'pending' || !videoId) return;

    let cancelled = false;
    let timer: number | undefined;
    let failedReads = 0;
    // Each tick is scheduled once the previous one settles, so slow reads
    // never overlap; a hidden tab only waits.
    const poll = async () => {
      let delay = TRANSCODING_POLL_MS;
      if (!document.hidden) {
        // An error page (a proxy 502 during a rollout) is retried next tick.
        const refreshedVideo = firstVideo(await getVideo(videoId));
        if (cancelled) return;
        if (refreshedVideo?.transcoding_status === 'ready') {
          const [mediaResponse, subtitleResponse] = await Promise.all([
            getMedia(videoId),
            getSubtitle(videoId),
          ]);
          if (cancelled) return;
          const mediaUrl = urlOf(mediaResponse);
          const subtitle = urlOf(subtitleResponse);
          // Showing the ready video ends this poll: its media, and its
          // subtitle if it has one, are read first.
          if (mediaUrl && (!refreshedVideo.subtitle_id || subtitle)) {
            setUrl(mediaUrl);
            setSubtitleUrl(subtitle);
            setVideo(refreshedVideo);
            return;
          }
          failedReads += 1;
          if (failedReads === READY_READ_ATTEMPTS) {
            setVideo(refreshedVideo);
            setLoadFailed(true);
            return;
          }
          delay = TRANSCODING_POLL_MS * 2 ** failedReads;
        } else if (refreshedVideo) {
          setVideo(refreshedVideo);
          if (refreshedVideo.transcoding_status !== 'pending') return;
        }
      }
      timer = window.setTimeout(poll, delay);
    };
    timer = window.setTimeout(poll, TRANSCODING_POLL_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [video?.transcoding_status, videoId]);

  // Refresh infrequently while the viewer is watching and a transcript is pending.
  useEffect(() => {
    if (
      !videoId ||
      video?.edited ||
      subtitleUrl ||
      !['pending', 'processing'].includes(video?.transcription_status || '')
    )
      return;
    let cancelled = false;
    const poll = window.setInterval(async () => {
      if (document.hidden) return;
      // An error page (a proxy 502 during a rollout) is retried next time.
      const refreshed = firstVideo(await getVideo(videoId));
      if (!refreshed || cancelled) return;
      if (refreshed.subtitle_id) {
        const subtitle = urlOf(await getSubtitle(videoId));
        if (!cancelled && subtitle) setSubtitleUrl(subtitle);
      } else if (
        !['pending', 'processing'].includes(
          refreshed.transcription_status || '',
        )
      ) {
        window.clearInterval(poll);
      }
    }, 300_000);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
    };
  }, [videoId, subtitleUrl, video?.transcription_status, video?.edited]);

  // ReactPlayer creates tracks when it mounts, but a transcript may arrive later.
  useEffect(() => {
    if (!subtitleUrl) return;
    const element = playerRef.current?.getInternalPlayer();
    if (!(element instanceof HTMLVideoElement)) return;
    let track = element.querySelector<HTMLTrackElement>(
      'track[kind="subtitles"][srclang="fr"]',
    );
    if (!track) {
      track = document.createElement('track');
      track.kind = 'subtitles';
      track.srclang = 'fr';
      element.appendChild(track);
    }
    track.label = t('subtitleTrackFrench');
    if (track.src !== subtitleUrl) track.src = subtitleUrl;
  }, [subtitleUrl, t]);

  const handleReplyClick = (index: number) => {
    const parent = commentaryList.filter((c) => c.parentid === null)[index];
    if (!parent) return;

    setParentCommentId(parent.id);
    setActiveParent(parent);

    const childComments = commentaryList
      .filter((c) => c.parentid === parent.id)
      .map((c) => ({
        id: c.id,
        sender:
          c.creator.username || `${c.creator.firstName} ${c.creator.lastName}`,
        content: c.content,
        avatar: `${
          currentUser ? currentUser.picture_id || PERSONA_IMAGE : PERSONA_IMAGE
        }`,
        created_at: c.createdAt,
        email: c.creator.email,
        likes: c.likes || 0,
        isLiked: c.isLiked || false,
      }));

    setConversations((prev) => ({
      ...prev,
      [parent.id]: childComments,
    }));

    setReplyPanelOpen(true);
  };

  const handleCloseReplyPanel = () => {
    setReplyPanelOpen(false);
    setParentCommentId(null);
    setActiveParent(null);
  };

  const handleShare = () => {
    navigator.clipboard.writeText(window.location.href).then(() => {
      setToast({
        message: 'Lien copié dans le presse-papiers',
        type: 'success',
      });
      setTimeout(() => setToast(null), 500);
    });
  };

  const handleReplyPanelLikeChange = async () => {
    if (!parentCommentId || !videoId) return;

    const commentsRes = await getComments(videoId);
    const likedCommentsRes = await getLikedComments();

    if (
      commentsRes &&
      likedCommentsRes &&
      Array.isArray(likedCommentsRes.data)
    ) {
      const likedCommentIds = new Set(
        likedCommentsRes.data.map((c: CommentObject) => c.id),
      );

      const commentsWithLikedStatus = commentsRes.data.map(
        (comment: CommentObject) => ({
          ...comment,
          isLiked: likedCommentIds.has(comment.id),
        }),
      );

      const sortedComments = sortCommentsByLikes(commentsWithLikedStatus);
      setCommentaryList(sortedComments);

      const parent = sortedComments.find(
        (c: CommentObject) => c.id === parentCommentId,
      );
      if (parent) {
        const currentConversation = conversations[parentCommentId] || [];
        const updatedConversation = currentConversation.map((msg) => {
          const freshComment = commentsWithLikedStatus.find(
            (c: CommentObject) => c.id === msg.id,
          );
          if (freshComment) {
            return {
              ...msg,
              likes: freshComment.likes || 0,
              isLiked: freshComment.isLiked || false,
            };
          }
          return msg;
        });

        setConversations((prev) => ({
          ...prev,
          [parentCommentId]: updatedConversation,
        }));
      }
    }
  };

  const handleSendReply = async (msg: string) => {
    if (!parentCommentId || !videoId || !video) return;

    const backendUser = localStorage.getItem('backendUser');
    if (!backendUser) {
      alert('Vous devez être connecté pour répondre à un commentaire.');
      return;
    }

    const user = JSON.parse(backendUser);
    if (!user.id) {
      alert('Erreur utilisateur : id manquant.');
      return;
    }

    await createComment({
      video: video,
      content: msg,
      creator: user.id,
      parentid: parentCommentId,
    });

    const [refreshed, likedCommentsRes] = await Promise.all([
      getComments(videoId),
      getLikedComments(),
    ]);

    if (refreshed && likedCommentsRes) {
      const likedComments = Array.isArray(likedCommentsRes.data)
        ? likedCommentsRes.data
        : [];
      const likedCommentIds = new Set(
        likedComments.map((c: CommentObject) => c.id),
      );

      const commentsWithLikedStatus = refreshed.data.map(
        (comment: CommentObject) => ({
          ...comment,
          isLiked: likedCommentIds.has(comment.id),
        }),
      );

      const sortedComments = sortCommentsByLikes(commentsWithLikedStatus);
      setCommentaryList(sortedComments);

      const parent = sortedComments.find(
        (c: CommentObject) => c.id === parentCommentId,
      );
      if (parent) {
        const parentChildComments = commentsWithLikedStatus
          .filter((c: CommentObject) => c.parentid === parent.id)
          .map((c: CommentObject) => ({
            id: c.id,
            sender:
              c.creator?.username ||
              `${c.creator.firstName} ${c.creator.lastName}`,
            content: c.content,
            avatar: `${
              currentUser
                ? currentUser.picture_id || PERSONA_IMAGE
                : PERSONA_IMAGE
            }`,
            created_at: c.createdAt,
            email: c.creator.email,
            likes: c.likes || 0,
            isLiked: c.isLiked || false,
          }));

        setConversations((prev) => ({
          ...prev,
          [parentCommentId]: parentChildComments,
        }));
      }
    }
  };

  const handleVideoEnded = () => {
    setIsPlaying(false);
    setShowEndScreen(true);
  };

  const handleReplay = () => {
    setShowEndScreen(false);
    try {
      playerRef.current?.seekTo?.(0, 'seconds');
    } catch (e) {
      console.warn('seekTo failed', e);
    }
    setIsPlaying(true);
  };

  const handleGoToNextVideo = async () => {
    const next = suggestedVideos?.[0];
    if (!next?.id) return;

    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch (e) {
        console.warn('exitFullscreen failed', e);
      }
    }

    setShowEndScreen(false);

    setIsPlaying(false);

    navigate(`/video/${next.id}`);
  };

  // The player reports its position twice a second: what does not depend on
  // it keeps the same elements, so that React skips it.
  const videoDescription = video?.description || '';
  const description = useMemo(
    () => (
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS}>
        {videoDescription}
      </ReactMarkdown>
    ),
    [videoDescription],
  );
  const suggestions = useMemo(
    () =>
      suggestedVideos.map((vid) => (
        <div key={vid.id} className={styles.thumbnailWrapper}>
          <Thumbnail
            Id={vid.id}
            title={vid.title}
            createBy={
              vid.creator?.username ||
              `${vid.creator.firstName} ${vid.creator.lastName}`
            }
            views={vid.views}
            createdAt={vid.createdAt.toString()}
            tags={vid.tags.map((tag) => tag.name)}
            edited={vid.edited}
            duration={vid.renderedDuration ?? vid.duration}
          />
        </div>
      )),
    [suggestedVideos],
  );

  if (isLoading) return <LoadingCircle />;
  if (loadFailed)
    return (
      <div className={styles.loadFailed}>
        <p>{t('errorLoadingVideo')}</p>
        <Button
          type={ButtonType.primary}
          label={t('retry')}
          onClick={() => setReloads((count) => count + 1)}
        />
      </div>
    );
  if (!video) return <NotFoundPage />;

  const formattedDate = new Date(video.createdAt);

  const backendUser = localStorage.getItem('backendUser');
  const currentUserId = backendUser
    ? JSON.parse(backendUser)?.id || null
    : null;
  const canEdit =
    currentUserId === video.creator.id ||
    ['admin', 'administrator'].includes(
      currentUser?.role ||
        (backendUser ? JSON.parse(backendUser)?.role : '') ||
        '',
    );

  const handleProfileClick = () => {
    const uname = video.creator?.username || video.creator.firstName;
    navigate(`/profile/${uname}`);
  };

  return (
    <div className={styles.containerGlobal}>
      <main className={styles.watchLayout}>
        {/* COLONNE PRINCIPALE */}
        {searchQuery && (
          <Link
            className={styles.backToResults}
            to={`/search?q=${encodeURIComponent(searchQuery)}`}
          >
            {t('videoSearch.backToResults', { query: searchQuery })}
          </Link>
        )}
        <div className={styles.playerArea}>
          {/* Player */}
          <div className={styles.playerWrapper}>
            {video.transcoding_status === 'pending' ? (
              <LoadingCircle />
            ) : video.transcoding_status === 'failed' ? (
              <p>{video.transcoding_error || 'Video transcoding failed'}</p>
            ) : (
              <>
                <ReactPlayer
                  ref={playerRef}
                  url={url}
                  playing={isPlaying}
                  controls
                  width="100%"
                  height="100%"
                  onPlay={() => {
                    setIsPlaying(true);
                    setShowEndScreen(false);
                  }}
                  onPause={() => setIsPlaying(false)}
                  onEnded={handleVideoEnded}
                  progressInterval={500}
                  onProgress={({ playedSeconds }) =>
                    setCurrentTime(playedSeconds)
                  }
                  onDuration={setPlayerDuration}
                  onReady={handlePlayerReady}
                  config={{
                    file: {
                      hlsOptions: {
                        startLevel: -1,
                        testBandwidth: true,
                        capLevelToPlayerSize: true,
                        abrEwmaDefaultEstimate: 3000000,
                      },
                      attributes: {
                        crossOrigin: 'anonymous',
                      },
                      tracks: subtitleUrl
                        ? [
                            {
                              kind: 'subtitles',
                              src: subtitleUrl,
                              srcLang: 'fr',
                              label: t('subtitleTrackFrench'),
                              default: false,
                            },
                          ]
                        : [],
                    },
                  }}
                />
                {qualityOptions.length > 1 && (
                  <label className={styles.qualityControl}>
                    <span>Qualité</span>
                    <select
                      aria-label="Qualité vidéo"
                      value={selectedQuality}
                      onChange={handleQualityChange}
                    >
                      <option value={-1}>Auto</option>
                      {qualityOptions.map((quality) => (
                        <option key={quality.level} value={quality.level}>
                          {quality.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            )}

            {/* A live region created with its text may not be announced: this
                one stays mounted, empty and hidden while there is no banner. */}
            <p
              className={
                startBanner !== null
                  ? styles.startBanner
                  : styles.startBannerIdle
              }
              role="status"
            >
              {startBanner !== null &&
                t('videoSearch.startBanner', {
                  time: formatTimestamp(startBanner),
                  query: searchQuery,
                })}
            </p>

            {/* ✅ END SCREEN OVERLAY (visible même en plein écran) */}
            {showEndScreen && (
              <div className={styles.endScreenOverlay}>
                <div className={styles.endScreenCard}>
                  <p className={styles.endScreenTitle}>
                    {t('lectureTerminée')}
                  </p>
                  {suggestedVideos?.[0] && (
                    <p className={styles.endScreenNextTitle}>
                      {t('recommandation')} :{' '}
                      <strong>{suggestedVideos[0].title}</strong>
                    </p>
                  )}
                  <div className={styles.endScreenActions}>
                    <button
                      type="button"
                      className={styles.endScreenBtnPrimary}
                      onClick={handleReplay}
                    >
                      {t('rejouer')}
                    </button>
                    <button
                      type="button"
                      className={styles.endScreenBtnSecondary}
                      onClick={handleGoToNextVideo}
                      disabled={!suggestedVideos?.[0]?.id}
                    >
                      {t('vidéoSuivante')}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Barre des passages, sous le lecteur */}
          <div className={styles.stripArea}>
            {!video.edited && (
              <PassageStrip
                duration={
                  playerDuration > 0 ? playerDuration : video.duration || null
                }
                passages={passages}
                currentTime={currentTime}
                isTouch={isTouch}
                onSeek={handleSeek}
              />
            )}
          </div>
        </div>

        {/* Panneau Transcription */}
        <div className={styles.panelArea}>
          {!video.edited && (
            <TranscriptPanel
              videoId={video.id}
              initialQuery={searchQuery}
              currentTime={currentTime}
              transcriptionStatus={video.transcription_status || ''}
              onSeek={handleSeek}
              onMatchesChange={setPassages}
              // A transcript that arrives while the page stays open is read.
              refreshKey={`${video.transcription_status ?? ''} ${subtitleUrl ?? ''}`}
            />
          )}
        </div>

        <div className={styles.infoColumn}>
          {/* Titre + tags */}
          <section className={styles.titleBlock}>
            <div className={styles.titleLeft}>
              <h2 className={styles.video_title}>{video.title}</h2>
              <div className={styles.titleMeta}>
                {video.edited && <span>{t('videoEdit.edited')}</span>}
                {typeof (video.renderedDuration ?? video.duration) ===
                  'number' && (
                  <span>
                    {formatTime(video.renderedDuration ?? video.duration ?? 0)}
                  </span>
                )}
              </div>
              <div className={styles.tagList}>
                <span className={styles.tagLabel}>{t('tagsLabel')}</span>
                {video.tags?.map((tag, id) => (
                  <Tag key={id} content={tag.name} />
                ))}
              </div>
            </div>

            <div className={styles.titleRight}>
              <img
                className={`${styles.copyButtonIcon} ${styles.smallButton}`}
                src={CopyButtonIcon}
                alt="Partager les filtres"
                onClick={handleShare}
              />
            </div>
            <div className={styles.titleRight}>
              <img
                src={
                  isFavorite ? FavorisFilterSelected : FavorisFilterNotSelected
                }
                alt={isFavorite ? 'En favoris' : 'Ajouter aux favoris'}
                className={styles.favoriteIcon}
                onClick={toggleFavorite}
              />

              {canEdit && (
                <div className={styles.titleActions}>
                  <Button
                    type={ButtonType.secondary}
                    label={t('videoEdit.editAction')}
                    onClick={() => navigate(`/video/${video.id}/edit`)}
                  />
                  {video.edited && (
                    <RevertVideoButton
                      videoId={video.id}
                      onReverted={() => setReloads((n) => n + 1)}
                    />
                  )}
                  <Button
                    type={ButtonType.primary}
                    label={t('modifyVideo')}
                    onClick={() =>
                      navigate(`/video/video-settings/${video.id}`)
                    }
                  />
                </div>
              )}
            </div>
          </section>

          {/* Ligne profil + actions */}
          <section className={styles.channelRow}>
            <div
              className={styles.profileDescription}
              onClick={handleProfileClick}
              style={{ cursor: 'pointer' }}
              title={`Voir le profil de ${
                video.creator?.username ||
                `${video.creator.firstName} ${video.creator.lastName}`
              }`}
            >
              <ProfileDescription
                firstname={`${video.creator.firstName} ${video.creator.lastName}`}
                lastname=""
                username={`${video.creator.username}`}
                email={video.creator.email}
                description={video.creator.description}
                state={ProfileDescriptionState.standard}
              />
            </div>
          </section>

          {/* Description + infos */}
          <section className={styles.descriptionBlock}>
            <h3 className={styles.video_description_title}> </h3>

            <div className={styles.video_description}>{description}</div>

            {/* Orateurs (internal_speakers) */}
            {Array.isArray(video.internal_speakers) &&
              video.internal_speakers.length > 0 && (
                <p className={styles.video_metaLine}>
                  <strong>{t('orateurs')} :</strong>{' '}
                  {video.internal_speakers
                    .map((u) => `${u.firstName} ${u.lastName}`.trim())
                    .filter(Boolean)
                    .join(', ')}
                </p>
              )}

            {/* Intervenants externes (external_speakers) */}
            {video.external_speakers?.trim() && (
              <p className={styles.video_metaLine}>
                <strong>{t('intervenantsExternes')} :</strong>{' '}
                {video.external_speakers}
              </p>
            )}

            <h3 className={styles.video_date}>
              {t('publiéLe')} :
              <br />
              {`${formattedDate.getDate().toString().padStart(2, '0')}/${(
                formattedDate.getMonth() + 1
              )
                .toString()
                .padStart(2, '0')}/${formattedDate.getFullYear()}`}
            </h3>
          </section>

          {/* Commentaires */}
          <section className={styles.commentsBlock}>
            <CommentReplyPanel
              open={replyPanelOpen}
              onClose={handleCloseReplyPanel}
              conversation={conversations[parentCommentId || ''] || []}
              parentComment={
                activeParent
                  ? {
                      content: activeParent.content,
                      firstname: activeParent.creator.firstName,
                      lastname: activeParent.creator.lastName,
                      username: `${video.creator.username}`,
                    }
                  : undefined
              }
              onSend={handleSendReply}
              onLikeChange={handleReplyPanelLikeChange}
            />

            <CommentBar
              onSubmit={async (text) => {
                if (!videoId) return;
                const backendUser = localStorage.getItem('backendUser');
                if (backendUser) {
                  await createComment({
                    parentid: null,
                    video: video,
                    content: text,
                    creator: JSON.parse(backendUser)?.id || '',
                  });
                }

                const [refreshed, likedCommentsRes] = await Promise.all([
                  getComments(videoId),
                  getLikedComments(),
                ]);

                if (refreshed && likedCommentsRes) {
                  const likedCommentIds = new Set(
                    likedCommentsRes.data.map((c: CommentObject) => c.id),
                  );

                  const commentsWithLikedStatus = refreshed.data.map(
                    (comment: CommentObject) => ({
                      ...comment,
                      isLiked: likedCommentIds.has(comment.id),
                    }),
                  );

                  setCommentaryList(
                    sortCommentsByLikes(commentsWithLikedStatus),
                  );
                }
              }}
            />

            <div className={styles.commentaryContainer}>
              {Array.isArray(commentaryList) &&
                commentaryList
                  .filter((comment) => comment.parentid === null)
                  .map((comment, index) => {
                    const replyCount = commentaryList.filter(
                      (c) => c.parentid === comment.id,
                    ).length;

                    return (
                      <Commentary
                        key={comment.id}
                        id={comment.id}
                        content={comment.content}
                        firstname={comment.creator.firstName}
                        lastname={comment.creator.lastName}
                        username={comment.creator.username}
                        email={comment.creator.email}
                        created_at={comment.createdAt}
                        onReplyClick={() => handleReplyClick(index)}
                        state={CommentaryDescriptionState.standard}
                        likes={comment.likes || 0}
                        isLiked={comment.isLiked || false}
                        replyCount={replyCount}
                      />
                    );
                  })}
            </div>
          </section>
        </div>

        {/* SIDEBAR */}
        <aside className={styles.sideColumn}>
          <div className={styles.sideSticky}>
            <div className={styles.miniatureList} ref={suggestionsRef}>
              {suggestions}
            </div>
          </div>
        </aside>
      </main>
      {toast && (
        <Toast
          message={toast.message}
          type={toast.type}
          onClose={() => setToast(null)}
        />
      )}
    </div>
  );
};

export default VideoMedia;

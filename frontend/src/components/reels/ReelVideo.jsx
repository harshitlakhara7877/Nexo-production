import { useEffect, useRef, useState } from "react";
import { Play, Volume2, VolumeX } from "lucide-react";

/*
 * A video that never decides on its own to play. `shouldPlay` comes from the
 * Explore page, which allows exactly one reel to be active.
 */
export default function ReelVideo({
  src,
  isActive,
  shouldPlay,
  shouldLoad,
  isMuted,
  onMutedChange,
}) {
  const videoRef = useRef(null);
  const pausedByUserRef = useRef(false);
  const [showPlayIcon, setShowPlayIcon] = useState(false);

  // Must stay above the playback effect so play() sees the right volume.
  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = isMuted;
  }, [isMuted]);

  // Rewind and forget a manual pause once the reel is scrolled away.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !isActive) return;

    return () => {
      pausedByUserRef.current = false;
      video.pause();
      video.currentTime = 0;
      setShowPlayIcon(false);
    };
  }, [isActive]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !shouldPlay || pausedByUserRef.current) return;

    let cancelled = false;

    const start = async () => {
      try {
        await video.play();
      } catch (error) {
        // AbortError only means we paused before playback began.
        if (cancelled || error.name !== "NotAllowedError") return;

        // Autoplay with sound was refused, so fall back to muted autoplay.
        video.muted = true;
        onMutedChange(true);

        try {
          await video.play();
        } catch {
          if (!cancelled) setShowPlayIcon(true);
        }
      }
    };

    start();

    return () => {
      cancelled = true;
      video.pause();
    };
  }, [shouldPlay, src, onMutedChange]);

  const togglePlayback = () => {
    const video = videoRef.current;
    if (!video || !shouldPlay) return;

    if (video.paused) {
      pausedByUserRef.current = false;
      video.play().catch(() => setShowPlayIcon(true));
    } else {
      pausedByUserRef.current = true;
      video.pause();
      setShowPlayIcon(true);
    }
  };

  return (
    <>
      <video
        ref={videoRef}
        src={src}
        loop
        playsInline
        preload={shouldLoad ? "auto" : "none"}
        onPlay={() => setShowPlayIcon(false)}
        className="h-full w-full object-contain"
      />

      <button
        type="button"
        onClick={togglePlayback}
        aria-label={showPlayIcon ? "Play video" : "Pause video"}
        className="absolute inset-0 flex cursor-pointer items-center justify-center"
      >
        {showPlayIcon && (
          <span className="rounded-full bg-black/60 p-4 backdrop-blur">
            <Play size={40} className="ml-0.5 fill-white text-white" />
          </span>
        )}
      </button>

      <button
        type="button"
        onClick={() => onMutedChange(!isMuted)}
        title={isMuted ? "Unmute" : "Mute"}
        aria-label={isMuted ? "Unmute video" : "Mute video"}
        className="absolute top-4 right-4 z-20 flex size-9 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur transition hover:bg-black/80"
      >
        {isMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
      </button>
    </>
  );
}

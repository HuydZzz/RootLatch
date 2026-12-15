"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { isTouchDevice } from "@/lib/device";
import styles from "./landing.module.css";

interface LivePictureProps {
  /** The classes that place the picture and size it. */
  className: string;
  /** The still: shown first, and kept where motion is reduced or the video cannot play. */
  still: string;
  /** The video made from the still: the same framing, a few seconds that loop. */
  video: string;
  width: number;
  height: number;
  /** Loads the still at once: for the picture at the top of the page. */
  eager?: boolean;
  /** Keeps the still on phones and tablets: for a page that needs their memory for something else. */
  stillOnTouch?: boolean;
}

/**
 * A still picture that moves: the video made from it plays while it is on
 * screen (or nearly) and pauses once it is off. The video fades in over the
 * still only once it is playing, so nothing blank ever shows. Where motion is
 * reduced or data is saved, the still stays and the video is never loaded.
 */
export function LivePicture({ className, still, video, width, height, eager = false, stillOnTouch = false }: LivePictureProps) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (element === null || (stillOnTouch && isTouchDevice())) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    let visible = false;
    const update = () => {
      if (visible && !reduce.matches && connection?.saveData !== true) {
        // A muted video may play by itself; some browsers want it set here.
        element.muted = true;
        element.play().catch(() => {
          // Not allowed to play (low power mode, for one): the still stays.
        });
      } else {
        element.pause();
      }
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) visible = entry.isIntersecting;
        update();
      },
      { rootMargin: "200px 0px" },
    );
    observer.observe(element);
    reduce.addEventListener("change", update);
    return () => {
      observer.disconnect();
      reduce.removeEventListener("change", update);
    };
  }, [stillOnTouch]);

  const classes = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(" ");
  return (
    <>
      <Image
        className={classes(className, styles.still, playing && styles.stillOff)}
        src={still}
        alt=""
        width={width}
        height={height}
        loading={eager ? "eager" : "lazy"}
      />
      <video
        ref={ref}
        className={classes(className, styles.motion, playing && styles.motionOn)}
        style={{ aspectRatio: `${width} / ${height}` }}
        src={video}
        muted
        loop
        playsInline
        preload="none"
        disablePictureInPicture
        disableRemotePlayback
        tabIndex={-1}
        onPlaying={() => setPlaying(true)}
      />
    </>
  );
}

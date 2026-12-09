function playVideo(video) {
    if (!video) return;
    const isPlaying =
      video.currentTime > 0 &&
      !video.paused &&
      !video.ended &&
      video.readyState > video.HAVE_CURRENT_DATA;
    if (!isPlaying) {
      const promise = video.play();
      if (promise && typeof promise.catch === 'function') {
        promise.catch((e) => {
          // Ignore AbortError caused by rapid srcObject/play transitions
          if (e?.name !== 'AbortError') {
            console.warn('Video playback deferred or failed:', e);
          }
        });
      }
    }
}

export default playVideo;

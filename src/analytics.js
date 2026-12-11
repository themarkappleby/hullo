// Initialize Google Analytics without leaking meeting room IDs (?id=... or #id=...)
const GA_MEASUREMENT_ID = 'G-34XM7HKRGQ';

if (typeof window !== 'undefined') {
  window.dataLayer = window.dataLayer || [];
  function gtag() {
    window.dataLayer.push(arguments);
  }
  gtag('js', new Date());
  gtag('config', GA_MEASUREMENT_ID, {
    page_location: `${window.location.origin}${window.location.pathname}`,
    page_path: window.location.pathname,
  });
}

import React, { useState } from "react";

// A picture, or the same empty square when it doesn't load
export default function Cover({ src, children }) {
  const [failed, setFailed] = useState(null);
  return src && failed !== src
    ? <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(src)} />
    : <span className="thumb">{children}</span>;
}

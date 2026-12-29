'use client';

import { useEffect, useRef, useState } from 'react';

export default function BlurImage({
  src,
  alt = '',
  className = 'h-full w-full object-cover',
  wrapperClassName = '',
  aspectClass = '',
  placeholderClassName = 'bg-[#E9E4DC] dark:bg-slate-800/80',
  loading = 'lazy',
  decoding = 'async',
  fetchPriority,
  onLoad,
  onError,
  ...rest
}) {
  const imgRef = useRef(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setLoaded(false);
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      setLoaded(true);
    }
  }, [src]);

  const handleLoad = (e) => {
    setLoaded(true);
    onLoad?.(e);
  };

  const handleError = (e) => {
    setLoaded(true);
    onError?.(e);
  };

  return (
    <div
      className={`relative overflow-hidden ${aspectClass} ${placeholderClassName} ${wrapperClassName}`.trim()}
    >
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        loading={loading}
        decoding={decoding}
        fetchPriority={fetchPriority}
        onLoad={handleLoad}
        onError={handleError}
        className={`${className} transition-[filter,transform,opacity] duration-500 ease-out will-change-[filter,transform] ${
          loaded ? 'blur-0 scale-100 opacity-100' : 'blur-md scale-[1.03] opacity-90'
        }`.trim()}
        {...rest}
      />
    </div>
  );
}

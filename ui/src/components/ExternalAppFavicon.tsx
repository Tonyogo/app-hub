import React, { useEffect, useMemo, useState } from 'react';
import { Globe } from 'lucide-react';
import {
  getOrderedCachedFaviconCandidates,
  markFaviconCandidateFailed,
  markFaviconCandidateSucceeded,
  normalizeFaviconTargetUrl,
  resolveExternalAppFavicons,
} from '../utils/discoverFaviconHelper';

export interface ExternalAppFaviconProps {
  url?: string;
  name: string;
  adminKey?: string;
  sizeClass?: string;
}

export const ExternalAppFavicon: React.FC<ExternalAppFaviconProps> = ({
  url,
  name,
  adminKey,
  sizeClass = 'w-5 h-5',
}) => {
  const normalizedUrl = useMemo(() => normalizeFaviconTargetUrl(url), [url]);

  const [candidates, setCandidates] = useState<string[]>(() =>
    normalizedUrl ? (getOrderedCachedFaviconCandidates(normalizedUrl) ?? []) : []
  );
  const [candidateIndex, setCandidateIndex] = useState(0);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!normalizedUrl) {
      setCandidates([]);
      setCandidateIndex(0);
      setLoadedSrc(null);
      return;
    }

    const cached = getOrderedCachedFaviconCandidates(normalizedUrl);
    if (cached !== null) {
      setCandidates(cached);
      setCandidateIndex(0);
      setLoadedSrc((prev) => (prev && cached[0] === prev ? prev : null));
      return;
    }

    let cancelled = false;
    setCandidates([]);
    setCandidateIndex(0);
    setLoadedSrc(null);

    resolveExternalAppFavicons(normalizedUrl, { adminKey }).then((resolved) => {
      if (cancelled) return;
      setCandidates(resolved);
      setCandidateIndex(0);
      setLoadedSrc(null);
    });

    return () => {
      cancelled = true;
    };
  }, [normalizedUrl, adminKey]);

  const currentSrc = candidateIndex < candidates.length ? candidates[candidateIndex] : null;
  const isCurrentLoaded = Boolean(currentSrc && loadedSrc === currentSrc);

  const handleError = () => {
    if (currentSrc) {
      markFaviconCandidateFailed(currentSrc);
    }
    setLoadedSrc(null);
    setCandidateIndex((prev) => prev + 1);
  };

  const handleLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    if (e.currentTarget.naturalWidth === 0 || e.currentTarget.naturalHeight === 0) {
      handleError();
      return;
    }
    if (normalizedUrl && currentSrc) {
      markFaviconCandidateSucceeded(normalizedUrl, currentSrc);
    }
    setLoadedSrc(currentSrc);
  };

  return (
    <span className="relative inline-flex items-center justify-center">
      {!isCurrentLoaded && <Globe className={sizeClass} />}
      {currentSrc && (
        <img
          key={currentSrc}
          src={currentSrc}
          alt={isCurrentLoaded ? name : ''}
          aria-hidden={!isCurrentLoaded}
          referrerPolicy="no-referrer"
          onLoad={handleLoad}
          onError={handleError}
          className={
            isCurrentLoaded
              ? `${sizeClass} object-contain rounded-[4px] shrink-0`
              : `${sizeClass} opacity-0 pointer-events-none absolute inset-0`
          }
        />
      )}
    </span>
  );
};

export default ExternalAppFavicon;

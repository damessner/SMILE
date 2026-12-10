import { useCallback, useEffect, useState } from 'react';
import type { BehaviorTag, BehaviorTagTargetType } from '../types';
import { getBehaviorTags } from '../services/api';

export const BEHAVIOR_TAG_UPDATED_EVENT = 'smile:behavior-tags-updated';

/**
 * Loads active school-wide behavior tags (optionally filtered by targetType)
 * and automatically refreshes when an administrator updates the catalog.
 */
export function useBehaviorTags(targetType?: BehaviorTagTargetType) {
  const [tags, setTags] = useState<BehaviorTag[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      setLoading(true);
      const res = await getBehaviorTags(targetType ? { targetType } : undefined);
      setTags(Array.isArray(res?.tags) ? res.tags : []);
    } catch {
      // Tag catalog is an enhancement; keep existing list or empty on transient error.
    } finally {
      setLoading(false);
    }
  }, [targetType]);

  useEffect(() => {
    void refresh();
    const handleUpdated = () => {
      void refresh();
    };
    window.addEventListener(BEHAVIOR_TAG_UPDATED_EVENT, handleUpdated);
    return () => {
      window.removeEventListener(BEHAVIOR_TAG_UPDATED_EVENT, handleUpdated);
    };
  }, [refresh]);

  return { tags, loading, refresh };
}

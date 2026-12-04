/* hooks/intent.ts — React Query hooks for the derived PR intent.
     GET  /pulls/:id/intent → PrIntentRecord (404 until first derived)
     POST /pulls/:id/intent → (re-)derive via the classifier LLM */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../api";
import type { PrIntentRecord } from "@devdigest/shared";

/** Stored intent for a PR; `null` data means "not derived yet" (404). */
export function usePrIntent(prId: string | null | undefined) {
  return useQuery({
    queryKey: ["pr-intent", prId],
    queryFn: async (): Promise<PrIntentRecord | null> => {
      try {
        return await api.get<PrIntentRecord>(`/pulls/${prId}/intent`);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }
    },
    enabled: !!prId,
  });
}

/** Manual derive / re-derive. Body-less POST; writes the result into the cache. */
export function useDeriveIntent(prId: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<PrIntentRecord>(`/pulls/${prId}/intent`),
    onSuccess: (data) => {
      qc.setQueryData(["pr-intent", prId], data);
    },
  });
}

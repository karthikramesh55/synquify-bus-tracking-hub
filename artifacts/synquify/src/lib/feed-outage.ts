import {
  useListLiveBuses,
  getListLiveBusesQueryKey,
} from "@workspace/api-client-react";

/**
 * Returns the time the city's GPS feed last updated when it is more than
 * 15 minutes old, otherwise null. Clears by itself when the feed recovers.
 */
export function useFeedOutage(cityId: string): Date | null {
  // A route filter that matches nothing keeps this status check tiny.
  const params = { city: cityId, route: "__status__" };
  const { data } = useListLiveBuses(params, {
    query: {
      queryKey: getListLiveBusesQueryKey(params),
      refetchInterval: 60_000,
    },
  });
  if (!data || data.city.id !== cityId) return null;
  if (Date.now() / 1000 - data.snapshotEpochSec <= 900) return null;
  return new Date(data.snapshotEpochSec * 1000);
}

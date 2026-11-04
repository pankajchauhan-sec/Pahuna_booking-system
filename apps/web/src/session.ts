/** Who is signed in, and the public facts of this web address. Both come from the API and are cached by TanStack Query. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type Me, type Site } from './api';

export const useSite = () => useQuery({ queryKey: ['site'], queryFn: () => api<Site>('/auth/site'), staleTime: 60_000 });

/** null = signed out (401). Other errors stay errors. */
export const useMe = () => useQuery({
  queryKey: ['me'],
  queryFn: async () => { try { return await api<Me>('/auth/me'); } catch (e) { if (e instanceof ApiError && e.status === 401) return null; throw e; } },
});

export function useSignedIn() {
  const qc = useQueryClient();
  return (me: Me) => { qc.setQueryData(['me'], me); void qc.invalidateQueries({ predicate: q => q.queryKey[0] !== 'me' }); };
}

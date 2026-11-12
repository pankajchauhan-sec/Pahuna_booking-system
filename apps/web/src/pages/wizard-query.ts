/** Where the hotel's first-run setup stands (S10): the shell's banner and the wizard share this query. */
import { useQuery } from '@tanstack/react-query';
import { api, type Me, type Wizard } from '../api';

export const useWizard = (me: Me) => useQuery({
  queryKey: ['wizard'], queryFn: () => api<Wizard>('/setup/wizard'),
  enabled: me.areas.includes('setup') && !me.cloudCopy && !me.support, staleTime: 30_000,
});

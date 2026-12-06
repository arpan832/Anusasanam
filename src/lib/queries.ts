import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './backend';

export function useSettingsQuery() {
  return useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings,
    staleTime: 60_000,
  });
}

export function useUserQuery() {
  return useQuery({
    queryKey: ['user'],
    queryFn: api.getUser,
    staleTime: 15_000,
  });
}

export function useSubjectsQuery() {
  return useQuery({
    queryKey: ['subjects'],
    queryFn: api.listSubjects,
    staleTime: 60_000,
  });
}

export function useProjectsQuery() {
  return useQuery({
    queryKey: ['projects'],
    queryFn: api.listProjects,
    staleTime: 15_000,
  });
}

export function useActiveFocusQuery() {
  return useQuery({
    queryKey: ['focus', 'active'],
    queryFn: api.getActiveFocusSession,
    staleTime: 5_000,
  });
}

export function useRuntimeInfoQuery() {
  return useQuery({
    queryKey: ['runtime'],
    queryFn: api.getRuntimeInfo,
    staleTime: 60_000,
  });
}

export function useInvalidateRegain() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ['overview'] });
    qc.invalidateQueries({ queryKey: ['user'] });
    qc.invalidateQueries({ queryKey: ['focus'] });
    qc.invalidateQueries({ queryKey: ['tasks'] });
    qc.invalidateQueries({ queryKey: ['routines'] });
    qc.invalidateQueries({ queryKey: ['journal'] });
    qc.invalidateQueries({ queryKey: ['reflection'] });
    qc.invalidateQueries({ queryKey: ['projects'] });
    qc.invalidateQueries({ queryKey: ['coding'] });
    qc.invalidateQueries({ queryKey: ['gamification'] });
    qc.invalidateQueries({ queryKey: ['analytics'] });
    qc.invalidateQueries({ queryKey: ['ai'] });
    qc.invalidateQueries({ queryKey: ['test-scores'] });
    qc.invalidateQueries({ queryKey: ['runtime'] });
    qc.invalidateQueries({ queryKey: ['backups'] });
    qc.invalidateQueries({ queryKey: ['blocked-apps'] });
    qc.invalidateQueries({ queryKey: ['interruptions'] });
    qc.invalidateQueries({ queryKey: ['app-usage'] });
  };
}

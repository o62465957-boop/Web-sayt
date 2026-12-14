import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, type UserProfile } from '../../lib/api.ts';
import { tr } from '../../shared/i18n.ts';
import { hasPermission } from '../../shared/permissions.ts';
import { useUiStore } from '../../store/uiStore.ts';
import { ModuleSkeleton } from './ModuleShared.tsx';

interface IdeaRow {
  id: number;
  kind: 'business' | 'app' | 'risk';
  title: string;
  description: string;
  impact: number;
  effort: number;
  likelihood: number;
  votes: number[];
  comments: { id: string; userName: string; text: string }[];
  ceoDecision: 'pending' | 'approved' | 'deferred' | 'rejected';
  ceoNote: string;
  createdByName: string;
}

export function IdeasModule({ user }: { user: UserProfile }) {
  const { lang, pushToast } = useUiStore();
  const queryClient = useQueryClient();
  const canCreate = hasPermission(user.permissions, 'ideas:create');
  const canDecide = hasPermission(user.permissions, 'ideas:decide');

  const ideasQ = useQuery({
    queryKey: ['ideas'],
    queryFn: () => apiFetch<{ ideas: IdeaRow[] }>('/api/ideas'),
  });

  const [kind, setKind] = useState<'business' | 'app' | 'risk'>('business');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [impact, setImpact] = useState(4);
  const [likelihood, setLikelihood] = useState(3);

  const createMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/ideas', {
        method: 'POST',
        body: JSON.stringify({ kind, title, description, impact, likelihood }),
      }),
    onSuccess: () => {
      setTitle('');
      setDescription('');
      queryClient.invalidateQueries({ queryKey: ['ideas'] });
      pushToast(tr('add', lang), 'success');
    },
  });

  const voteMut = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/ideas/${id}/vote`, { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['ideas'] }),
  });

  const decideMut = useMutation({
    mutationFn: ({ id, ceoDecision }: { id: number; ceoDecision: string }) =>
      apiFetch(`/api/ideas/${id}/decision`, { method: 'PATCH', body: JSON.stringify({ ceoDecision }) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['ideas'] }),
  });

  if (ideasQ.isLoading) return <ModuleSkeleton />;

  const list = ideasQ.data?.ideas ?? [];

  return (
    <div className="space-y-6">
      {canCreate && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMut.mutate();
          }}
          className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]"
        >
          <h3 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('ideas', lang)}</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-5">
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as typeof kind)}
              className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-2.5 text-xs font-bold dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            >
              <option value="business">{tr('idea_business', lang)}</option>
              <option value="app">{tr('idea_app', lang)}</option>
              <option value="risk">{tr('idea_risk', lang)}</option>
            </select>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={tr('title_placeholder', lang)}
              className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B] sm:col-span-2"
            />
            <select
              value={impact}
              onChange={(e) => setImpact(Number(e.target.value))}
              className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-2.5 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {tr('impact_label', lang)}: {n}/5
                </option>
              ))}
            </select>
            <button type="submit" className="h-10 rounded-lg bg-[#0B3C5D] text-xs font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]">
              {tr('add', lang)}
            </button>
          </div>
          <div className="mt-2 flex gap-2">
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={tr('details_placeholder', lang)}
              className="h-9 flex-1 rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            {kind === 'risk' && (
              <select
                value={likelihood}
                onChange={(e) => setLikelihood(Number(e.target.value))}
                className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {tr('likelihood_label', lang)}: {n}/5
                  </option>
                ))}
              </select>
            )}
          </div>
        </form>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {list.map((item) => {
          const voted = item.votes.includes(user.id);
          const riskScore = item.kind === 'risk' ? item.impact * item.likelihood : null;
          return (
            <div key={item.id} className="rounded-xl border border-[#D6E4EE] bg-white p-4 dark:border-[#1C3D53] dark:bg-[#0E2535]">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[11px] font-bold uppercase text-[#5B7183] dark:text-[#92AAB9]">
                    {tr(`idea_${item.kind}`, lang)} · {tr('impact_label', lang)} {item.impact}/5
                    {riskScore != null && ` · ${tr('risk_label', lang)} ${riskScore}/25`} · {item.createdByName}
                  </div>
                  <h4 className="mt-1 text-sm font-extrabold">{item.title}</h4>
                </div>
                <button
                  type="button"
                  onClick={() => voteMut.mutate(item.id)}
                  className={`h-8 rounded-lg border px-2.5 text-xs font-bold ${
                    voted
                      ? 'border-[#0B3C5D] bg-[#0B3C5D] text-white dark:border-[#4FC3F7] dark:bg-[#4FC3F7] dark:text-[#06202F]'
                      : 'border-[#D6E4EE] dark:border-[#1C3D53]'
                  }`}
                >
                  ▲ {item.votes.length}
                </button>
              </div>
              {item.description && <p className="mt-2 text-xs text-[#5B7183] dark:text-[#92AAB9]">{item.description}</p>}
              <div className="mt-3 flex items-center justify-between border-t border-[#EAF1F6] pt-2.5 text-xs dark:border-[#1C3D53]">
                <span className="font-bold uppercase text-[#0B3C5D] dark:text-[#4FC3F7]">
                  {tr('ceo_decision_prefix', lang)} {tr(`dec_${item.ceoDecision}`, lang)}
                </span>
                {canDecide && (
                  <select
                    value={item.ceoDecision}
                    onChange={(e) => decideMut.mutate({ id: item.id, ceoDecision: e.target.value })}
                    className="h-8 rounded border border-[#D6E4EE] bg-white px-2 text-xs font-semibold dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                  >
                    <option value="pending">{tr('dec_pending', lang)}</option>
                    <option value="approved">{tr('dec_approved', lang)}</option>
                    <option value="deferred">{tr('dec_deferred', lang)}</option>
                    <option value="rejected">{tr('dec_rejected', lang)}</option>
                  </select>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

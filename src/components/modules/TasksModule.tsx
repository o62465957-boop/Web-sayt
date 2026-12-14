import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, apiFetch, type UserProfile } from '../../lib/api.ts';
import { formatTashkentTime } from '../../shared/domain.ts';
import { tr } from '../../shared/i18n.ts';
import { DEPARTMENTS, hasPermission } from '../../shared/permissions.ts';
import { useUiStore } from '../../store/uiStore.ts';
import { PeakIcon } from '../Icons.tsx';
import { ConfirmDialog, ModuleSkeleton } from './ModuleShared.tsx';

interface TaskRow {
  id: number;
  title: string;
  description: string;
  assigneeRole: string;
  assigneeName: string;
  department: string;
  dueDate: string;
  priority: number;
  status: number;
  comments: { id: string; userName: string; text: string; createdAt: string }[];
  statusHistory: { status: number; by: string; at: string }[];
  version: number;
}

export function TasksModule({ user }: { user: UserProfile }) {
  const { lang, pushToast } = useUiStore();
  const queryClient = useQueryClient();
  const canCreate = hasPermission(user.permissions, 'tasks:create');
  const canApprove = hasPermission(user.permissions, 'tasks:approve');

  const [viewMode, setViewMode] = useState<'kanban' | 'table'>('kanban');
  const [selectedTaskId, setSelectedTaskId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TaskRow | null>(null);
  const [commentText, setCommentText] = useState('');

  const [title, setTitle] = useState('');
  const [assigneeRole, setAssigneeRole] = useState('emp');
  const [assigneeName, setAssigneeName] = useState('');
  const [department, setDepartment] = useState('factory');
  const [dueDate, setDueDate] = useState('');
  const [priority, setPriority] = useState(0);

  const tasksQ = useQuery({
    queryKey: ['tasks'],
    queryFn: () => apiFetch<{ tasks: TaskRow[] }>('/api/tasks'),
  });

  const createMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title,
          assigneeRole,
          assigneeName: assigneeName || assigneeRole.toUpperCase(),
          department,
          dueDate,
          priority,
        }),
      }),
    onSuccess: () => {
      setTitle('');
      setAssigneeName('');
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      pushToast(tr('add', lang), 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error'),
  });

  const statusMut = useMutation({
    mutationFn: ({ id, status, version }: { id: number; status: number; version: number }) =>
      apiFetch(`/api/tasks/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status, version }) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['tasks'] }),
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        pushToast(tr('conflict_msg', lang), 'error');
        queryClient.invalidateQueries({ queryKey: ['tasks'] });
      } else {
        pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error');
      }
    },
  });

  const commentMut = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/api/tasks/${id}/comments`, { method: 'POST', body: JSON.stringify({ text: commentText }) }),
    onSuccess: () => {
      setCommentText('');
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
  });

  const deleteMut = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/tasks/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setDeleteTarget(null);
      setSelectedTaskId(null);
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      pushToast(tr('delete', lang), 'info');
    },
  });

  if (tasksQ.isLoading) return <ModuleSkeleton />;

  const list = tasksQ.data?.tasks ?? [];
  const selected = list.find((t) => t.id === selectedTaskId) ?? null;
  const todayStr = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-5">
      {/* View Switch & Quick Create */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-[#D6E4EE] bg-white p-1 dark:border-[#1C3D53] dark:bg-[#0E2535]">
          <button
            type="button"
            onClick={() => setViewMode('kanban')}
            className={`rounded-md px-3 py-1.5 text-xs font-bold ${
              viewMode === 'kanban' ? 'bg-[#0B3C5D] text-white dark:bg-[#4FC3F7] dark:text-[#06202F]' : 'text-[#5B7183]'
            }`}
          >
            {tr('kanban', lang)}
          </button>
          <button
            type="button"
            onClick={() => setViewMode('table')}
            className={`rounded-md px-3 py-1.5 text-xs font-bold ${
              viewMode === 'table' ? 'bg-[#0B3C5D] text-white dark:bg-[#4FC3F7] dark:text-[#06202F]' : 'text-[#5B7183]'
            }`}
          >
            {tr('table_view', lang)}
          </button>
        </div>
      </div>

      {canCreate && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMut.mutate();
          }}
          className="grid gap-2 rounded-xl border border-[#D6E4EE] bg-white p-4 dark:border-[#1C3D53] dark:bg-[#0E2535] sm:grid-cols-6"
        >
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={tr('task_title_placeholder', lang)}
            className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B] sm:col-span-2"
          />
          <select
            value={assigneeRole}
            onChange={(e) => setAssigneeRole(e.target.value)}
            className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
          >
            {['emp', 'ops', 'qc', 'acc', 'hr', 'stat'].map((r) => (
              <option key={r} value={r}>
                {tr(r === 'hr' ? 'hr_role' : r, lang)}
              </option>
            ))}
          </select>
          <select
            value={department}
            onChange={(e) => setDepartment(e.target.value)}
            className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
          >
            {DEPARTMENTS.map((d) => (
              <option key={d} value={d}>
                {tr(`dept_${d}`, lang)}
              </option>
            ))}
          </select>
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
          />
          <div className="flex gap-2">
            <select
              value={priority}
              onChange={(e) => setPriority(Number(e.target.value))}
              className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            >
              <option value={0}>{tr('priority_normal', lang)}</option>
              <option value={1}>{tr('priority_urgent', lang)}</option>
            </select>
            <button type="submit" className="h-9 flex-1 rounded-lg bg-[#0B3C5D] px-3 text-xs font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]">
              {tr('add', lang)}
            </button>
          </div>
        </form>
      )}

      {viewMode === 'kanban' ? (
        <div className="grid gap-3 md:grid-cols-5">
          {[0, 1, 2, 3, 4].map((st) => {
            const colTasks = list.filter((t) => t.status === st);
            return (
              <div key={st} className="rounded-xl border border-[#D6E4EE] bg-[#F3F8FB] p-3 dark:border-[#1C3D53] dark:bg-[#0A1D2B]">
                <div className="mb-2.5 flex items-center justify-between text-xs font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">
                  <span>{tr(`ts${st}`, lang)}</span>
                  <span>{colTasks.length}</span>
                </div>
                <div className="space-y-2">
                  {colTasks.map((t) => {
                    const overdue = Boolean(t.dueDate && t.dueDate < todayStr && t.status < 4);
                    const nextAllowed = t.status < 3 || (t.status === 3 && canApprove);
                    return (
                      <div
                        key={t.id}
                        className="rounded-lg border border-[#D6E4EE] bg-white p-3 text-xs dark:border-[#1C3D53] dark:bg-[#0E2535]"
                      >
                        <button type="button" onClick={() => setSelectedTaskId(t.id)} className="text-left font-bold hover:underline">
                          {t.title}
                        </button>
                        <div className="mt-1 text-[11px] text-[#5B7183] dark:text-[#92AAB9]">
                          {t.assigneeName} · {t.dueDate || '—'}
                          {overdue && <span className="ml-1 font-bold text-red-600">· {tr('ts_overdue', lang)}</span>}
                        </div>
                        <div className="mt-2 flex items-center justify-between gap-1">
                          {t.status < 4 && nextAllowed && (
                            <button
                              type="button"
                              onClick={() => statusMut.mutate({ id: t.id, status: t.status + 1, version: t.version })}
                              className="rounded bg-[#0B3C5D] px-2 py-1 text-[10px] font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]"
                            >
                              {tr(`ts${t.status + 1}`, lang)}
                            </button>
                          )}
                          {canCreate && (
                            <button type="button" onClick={() => setDeleteTarget(t)} className="ml-auto text-[11px] text-red-600">
                              {tr('delete', lang)}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[#D6E4EE] bg-white dark:border-[#1C3D53] dark:bg-[#0E2535]">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 border-b border-[#D6E4EE] bg-[#F3F8FB] text-[11px] font-bold uppercase text-[#5B7183] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#92AAB9]">
              <tr>
                <th className="px-4 py-2.5">{tr('task_col', lang)}</th>
                <th className="px-4 py-2.5">{tr('assignee_col', lang)}</th>
                <th className="px-4 py-2.5">{tr('due_col', lang)}</th>
                <th className="px-4 py-2.5">{tr('filter', lang)}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAF1F6] dark:divide-[#1C3D53]">
              {list.map((t) => (
                <tr key={t.id} onClick={() => setSelectedTaskId(t.id)} className="cursor-pointer hover:bg-[#F3F8FB] dark:hover:bg-[#0A1D2B]">
                  <td className="px-4 py-2.5 font-bold">{t.title}</td>
                  <td className="px-4 py-2.5">{t.assigneeName}</td>
                  <td className="px-4 py-2.5">{t.dueDate || '—'}</td>
                  <td className="px-4 py-2.5 font-bold">{tr(`ts${t.status}`, lang)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Comments & History Drawer Modal */}
      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setSelectedTaskId(null)}>
          <div
            className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-extrabold">{selected.title}</h3>
                <p className="text-xs text-[#5B7183] dark:text-[#92AAB9]">
                  {selected.assigneeName} · {tr(`ts${selected.status}`, lang)}
                </p>
              </div>
              <button type="button" onClick={() => setSelectedTaskId(null)}>
                <PeakIcon name="x" size={16} />
              </button>
            </div>
            <div className="mt-4 space-y-2 border-t border-[#EAF1F6] pt-3 text-xs dark:border-[#1C3D53]">
              <div className="font-bold">{tr('history_label', lang)}</div>
              {selected.statusHistory.map((h, i) => (
                <div key={i} className="text-[11px] text-[#5B7183] dark:text-[#92AAB9]">
                  {tr(`ts${h.status}`, lang)} · {h.by} · {formatTashkentTime(h.at)}
                </div>
              ))}
            </div>
            <div className="mt-4 space-y-2 border-t border-[#EAF1F6] pt-3 text-xs dark:border-[#1C3D53]">
              <div className="font-bold">{tr('comments_label', lang)} ({selected.comments.length})</div>
              {selected.comments.map((c) => (
                <div key={c.id} className="rounded bg-[#F3F8FB] p-2 dark:bg-[#0A1D2B]">
                  <strong>{c.userName}:</strong> {c.text}
                </div>
              ))}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  commentMut.mutate(selected.id);
                }}
                className="flex gap-2 pt-2"
              >
                <input
                  type="text"
                  required
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder={tr('add_comment_placeholder', lang)}
                  className="h-9 flex-1 rounded-lg border border-[#D6E4EE] bg-white px-2.5 dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                />
                <button type="submit" className="h-9 rounded-lg bg-[#0B3C5D] px-3 font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]">
                  {tr('add', lang)}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={tr('delete', lang)}
        message={deleteTarget ? `${tr('delete_task_confirm', lang)} "${deleteTarget.title}"?` : ''}
        danger
        lang={lang}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && deleteMut.mutate(deleteTarget.id)}
      />
    </div>
  );
}

import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { apiFetch, type UserProfile } from '../../lib/api.ts';
import { formatTashkentTime } from '../../shared/domain.ts';
import { tr } from '../../shared/i18n.ts';
import { DEPARTMENTS, hasPermission } from '../../shared/permissions.ts';
import { useUiStore } from '../../store/uiStore.ts';
import { PeakIcon } from '../Icons.tsx';
import { ModuleSkeleton, downloadWithAuth } from './ModuleShared.tsx';

interface AttachmentMeta {
  fileId: number;
  name: string;
  size: number;
}

interface LetterReply {
  id: number;
  senderName: string;
  senderRole: string;
  bodyHtml: string;
  createdAt: string;
}

interface LetterRow {
  id: number;
  regNumber: string;
  direction: string;
  templateType: string;
  senderId: number;
  senderName: string;
  senderDept: string;
  recipientDept: string;
  subject: string;
  bodyHtml: string;
  priority: string;
  deadline: string;
  status: string;
  readAt: string | null;
  readBy: string | null;
  attachments: AttachmentMeta[];
  replies: LetterReply[];
  createdAt: string;
}

// Safely render sanitized rich HTML using DOMParser -> React nodes (no raw innerHTML)
function SafeRichHtml({ html }: { html: string }) {
  const nodes = useMemo(() => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html || '<p></p>', 'text/html');
    const renderNode = (node: ChildNode, key: number): React.ReactNode => {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent;
      if (node.nodeType !== Node.ELEMENT_NODE) return null;
      const el = node as HTMLElement;
      const tag = el.tagName.toLowerCase();
      const children = Array.from(el.childNodes).map((c, idx) => renderNode(c, idx));
      switch (tag) {
        case 'p':
          return <p key={key} className="mb-2 leading-relaxed">{children}</p>;
        case 'h1':
          return <h1 key={key} className="mb-2 text-lg font-extrabold">{children}</h1>;
        case 'h2':
          return <h2 key={key} className="mb-2 text-base font-extrabold">{children}</h2>;
        case 'h3':
          return <h3 key={key} className="mb-1.5 text-sm font-bold">{children}</h3>;
        case 'strong':
        case 'b':
          return <strong key={key} className="font-bold">{children}</strong>;
        case 'em':
        case 'i':
          return <em key={key}>{children}</em>;
        case 'u':
          return <u key={key}>{children}</u>;
        case 'ul':
          return <ul key={key} className="mb-2 list-disc pl-5">{children}</ul>;
        case 'ol':
          return <ol key={key} className="mb-2 list-decimal pl-5">{children}</ol>;
        case 'li':
          return <li key={key}>{children}</li>;
        case 'blockquote':
          return <blockquote key={key} className="my-2 border-l-2 border-[#4FC3F7] pl-3 italic">{children}</blockquote>;
        case 'table':
          return <table key={key} className="my-2 w-full border-collapse border border-[#D6E4EE] text-xs">{children}</table>;
        case 'thead':
          return <thead key={key} className="bg-[#F3F8FB]">{children}</thead>;
        case 'tbody':
          return <tbody key={key}>{children}</tbody>;
        case 'tr':
          return <tr key={key}>{children}</tr>;
        case 'th':
          return <th key={key} className="border border-[#D6E4EE] px-2 py-1 text-left font-bold">{children}</th>;
        case 'td':
          return <td key={key} className="border border-[#D6E4EE] px-2 py-1">{children}</td>;
        case 'br':
          return <br key={key} />;
        default:
          return <span key={key}>{children}</span>;
      }
    };
    return Array.from(doc.body.childNodes).map((c, idx) => renderNode(c, idx));
  }, [html]);

  return <div className="text-sm text-[#0E2433] dark:text-[#E8F1F7]">{nodes}</div>;
}

const TEMPLATES: Record<string, string> = {
  notice: '<p><strong>PEAK BEVERAGE FACTORY</strong></p><p>Rasmiy xabarnoma matni...</p>',
  order: '<p><strong>BUYRUQ</strong></p><p>Ishlab chiqarish jarayonini yaxshilash maqsadida...</p>',
  request: '<p><strong>SOʻROVNOMA</strong></p><p>Boʻlim faoliyati uchun zarur boʻlgan materiallar...</p>',
  reply: '<p><strong>JAVOB XATI</strong></p><p>Sizning murojaatingiz koʻrib chiqildi...</p>',
};

export function LettersModule({ user }: { user: UserProfile }) {
  const { lang, pushToast } = useUiStore();
  const queryClient = useQueryClient();
  const canSend = hasPermission(user.permissions, 'letters:send');
  const canWordIo = hasPermission(user.permissions, 'letters:word_io');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [composing, setComposing] = useState(false);

  const [subject, setSubject] = useState('');
  const [recipientDept, setRecipientDept] = useState('all');
  const [direction, setDirection] = useState<'outgoing' | 'incoming'>('outgoing');
  const [templateType, setTemplateType] = useState<'order' | 'request' | 'notice' | 'reply'>('notice');
  const [priority, setPriority] = useState<'normal' | 'urgent'>('normal');
  const [attachments, setAttachments] = useState<AttachmentMeta[]>([]);
  const [replyText, setReplyText] = useState('');

  const editor = useEditor({
    extensions: [StarterKit],
    content: TEMPLATES.notice,
  });

  const lettersQ = useQuery({
    queryKey: ['letters', search, statusFilter],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search) qs.set('q', search);
      if (statusFilter) qs.set('status', statusFilter);
      return apiFetch<{ letters: LetterRow[] }>(`/api/letters?${qs.toString()}`);
    },
  });

  const sendMut = useMutation({
    mutationFn: (status: 'sent' | 'draft') =>
      apiFetch<{ letter: LetterRow }>('/api/letters', {
        method: 'POST',
        body: JSON.stringify({
          direction,
          templateType,
          recipientDept,
          subject,
          bodyHtml: editor?.getHTML() || '<p></p>',
          priority,
          status,
          attachments,
        }),
      }),
    onSuccess: (res) => {
      setComposing(false);
      setSubject('');
      setAttachments([]);
      setSelectedId(res.letter.id);
      queryClient.invalidateQueries({ queryKey: ['letters'] });
      pushToast(res.letter.regNumber, 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error'),
  });

  const markReadMut = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/letters/${id}/read`, { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['letters'] }),
  });

  const replyMut = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/api/letters/${id}/reply`, {
        method: 'POST',
        body: JSON.stringify({ bodyHtml: `<p>${replyText.replace(/</g, '&lt;')}</p>` }),
      }),
    onSuccess: () => {
      setReplyText('');
      queryClient.invalidateQueries({ queryKey: ['letters'] });
      pushToast(tr('save', lang), 'success');
    },
  });

  const closeMut = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/api/letters/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status: 'closed' }) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['letters'] }),
  });

  const handleImportDocx = async (file: File) => {
    try {
      const buf = await file.arrayBuffer();
      const base64 = btoa(String.fromCharCode(...new Uint8Array(buf)));
      const res = await apiFetch<{ html: string }>('/api/letters/import-docx', {
        method: 'POST',
        body: JSON.stringify({ filename: file.name, base64 }),
      });
      editor?.commands.setContent(res.html || '<p></p>');
      if (!subject) setSubject(file.name.replace(/\.docx$/i, ''));
      setComposing(true);
      pushToast(tr('docx_imported', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error');
    }
  };

  const handleAttachFile = async (file: File) => {
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiFetch<{ file: { id: number; name: string; size: number } }>('/api/files/upload', {
        method: 'POST',
        body: fd,
      });
      setAttachments((prev) => [...prev, { fileId: res.file.id, name: res.file.name, size: res.file.size }]);
      pushToast(`${tr('attached', lang)}: ${res.file.name}`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error');
    }
  };

  const downloadAttachment = async (fileId: number) => {
    const res = await apiFetch<{ downloadUrl: string }>(`/api/files/${fileId}/signed-url`);
    const a = document.createElement('a');
    a.href = res.downloadUrl;
    a.download = '';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  if (lettersQ.isLoading) return <ModuleSkeleton />;

  const list = lettersQ.data?.letters ?? [];
  const selected = list.find((l) => l.id === selectedId) ?? list[0] ?? null;

  const openLetter = (l: LetterRow) => {
    setSelectedId(l.id);
    setComposing(false);
    if (l.status === 'sent' && l.senderId !== user.id) {
      markReadMut.mutate(l.id);
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#D6E4EE] bg-white p-3 dark:border-[#1C3D53] dark:bg-[#0E2535]">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tr('search', lang)}
            className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2.5 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
          >
            <option value="">{tr('all', lang)}</option>
            <option value="sent">{tr('letter_sent', lang)}</option>
            <option value="read">{tr('letter_read', lang)}</option>
            <option value="answered">{tr('letter_answered', lang)}</option>
            <option value="closed">{tr('letter_closed', lang)}</option>
            <option value="draft">{tr('letter_draft', lang)}</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canWordIo && (
            <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-[#D6E4EE] px-3 text-xs font-bold hover:bg-[#F3F8FB] dark:border-[#1C3D53] dark:hover:bg-[#0A1D2B]">
              <PeakIcon name="upload" size={14} />
              <span>{tr('import_docx', lang)}</span>
              <input
                type="file"
                accept=".docx"
                className="hidden"
                onChange={(e) => e.target.files?.[0] && handleImportDocx(e.target.files[0])}
              />
            </label>
          )}
          {canSend && (
            <button
              type="button"
              onClick={() => setComposing(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0B3C5D] px-3.5 text-xs font-bold text-white whitespace-nowrap dark:bg-[#4FC3F7] dark:text-[#06202F]"
            >
              <PeakIcon name="plus" size={14} />
              <span>{tr('compose_letter', lang)}</span>
            </button>
          )}
        </div>
      </div>

      {/* Master-Detail Split */}
      <div className="grid gap-4 lg:grid-cols-5">
        <div className="divide-y divide-[#EAF1F6] rounded-xl border border-[#D6E4EE] bg-white dark:divide-[#1C3D53] dark:border-[#1C3D53] dark:bg-[#0E2535] lg:col-span-2">
          {list.length === 0 ? (
            <p className="p-6 text-center text-xs text-[#5B7183] dark:text-[#92AAB9]">{tr('no_data', lang)}</p>
          ) : (
            list.map((l) => {
              const active = !composing && selected?.id === l.id;
              return (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => openLetter(l)}
                  className={`block w-full px-4 py-3 text-left transition-colors ${
                    active ? 'bg-[#EAF1F6] dark:bg-[#143347]' : 'hover:bg-[#F3F8FB] dark:hover:bg-[#0A1D2B]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono font-bold text-[#0B3C5D] dark:text-[#4FC3F7]">{l.regNumber}</span>
                    <span className="font-bold uppercase text-[#5B7183] dark:text-[#92AAB9]">{tr(`letter_${l.status}`, lang)}</span>
                  </div>
                  <div className="mt-1 truncate text-xs font-bold">{l.subject}</div>
                  <div className="mt-1 truncate text-[11px] text-[#5B7183] dark:text-[#92AAB9]">
                    {l.senderName} → {l.recipientDept === 'all' ? tr('all', lang) : (DEPARTMENTS as readonly string[]).includes(l.recipientDept) ? tr(`dept_${l.recipientDept}`, lang) : l.recipientDept}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535] lg:col-span-3">
          {composing ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('compose_letter', lang)}</h3>
                <button type="button" onClick={() => setComposing(false)} className="text-xs text-[#5B7183]">
                  {tr('cancel', lang)}
                </button>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <select
                  value={recipientDept}
                  onChange={(e) => setRecipientDept(e.target.value)}
                  className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                >
                  <option value="all">{tr('all', lang)}</option>
                  {DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>
                      {tr(`dept_${d}`, lang)}
                    </option>
                  ))}
                </select>
                <select
                  value={templateType}
                  onChange={(e) => {
                    const t = e.target.value as typeof templateType;
                    setTemplateType(t);
                    editor?.commands.setContent(TEMPLATES[t] || '<p></p>');
                  }}
                  className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                >
                  <option value="notice">{tr('letter_notice', lang)}</option>
                  <option value="order">{tr('letter_order', lang)}</option>
                  <option value="request">{tr('letter_request', lang)}</option>
                  <option value="reply">{tr('letter_reply', lang)}</option>
                </select>
                <select
                  value={direction}
                  onChange={(e) => setDirection(e.target.value as typeof direction)}
                  className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                >
                  <option value="outgoing">{tr('letter_outgoing', lang)}</option>
                  <option value="incoming">{tr('letter_incoming', lang)}</option>
                </select>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder={tr('letter_subject', lang)}
                  className="h-10 flex-1 rounded-lg border border-[#D6E4EE] bg-white px-3 text-sm font-semibold dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                />
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as 'normal' | 'urgent')}
                  className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-2.5 text-xs font-bold dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                >
                  <option value="normal">{tr('priority_normal', lang)}</option>
                  <option value="urgent">{tr('priority_urgent', lang)}</option>
                </select>
              </div>

              {/* TipTap Toolbar */}
              <div className="flex flex-wrap gap-1 rounded-t-lg border border-[#D6E4EE] bg-[#F3F8FB] p-1.5 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]">
                <button type="button" onClick={() => editor?.chain().focus().toggleBold().run()} className="rounded px-2 py-1 font-bold hover:bg-white dark:hover:bg-[#0E2535]">
                  B
                </button>
                <button type="button" onClick={() => editor?.chain().focus().toggleItalic().run()} className="rounded px-2 py-1 italic hover:bg-white dark:hover:bg-[#0E2535]">
                  I
                </button>
                <button type="button" onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()} className="rounded px-2 py-1 font-bold hover:bg-white dark:hover:bg-[#0E2535]">
                  H2
                </button>
                <button type="button" onClick={() => editor?.chain().focus().toggleBulletList().run()} className="rounded px-2 py-1 hover:bg-white dark:hover:bg-[#0E2535]">
                  {tr('list_bullet', lang)}
                </button>
                <button type="button" onClick={() => editor?.chain().focus().toggleOrderedList().run()} className="rounded px-2 py-1 hover:bg-white dark:hover:bg-[#0E2535]">
                  {tr('list_ordered', lang)}
                </button>
              </div>
              <div className="min-h-[180px] rounded-b-lg border border-t-0 border-[#D6E4EE] p-3 text-sm dark:border-[#1C3D53]">
                <EditorContent editor={editor} />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-[#D6E4EE] px-3 text-xs font-semibold dark:border-[#1C3D53]">
                  <PeakIcon name="upload" size={14} />
                  <span>{tr('upload', lang)} ({attachments.length})</span>
                  <input type="file" className="hidden" onChange={(e) => e.target.files?.[0] && handleAttachFile(e.target.files[0])} />
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => sendMut.mutate('draft')}
                    className="h-9 rounded-lg border border-[#D6E4EE] px-3.5 text-xs font-bold dark:border-[#1C3D53]"
                  >
                    {tr('letter_draft', lang)}
                  </button>
                  <button
                    type="button"
                    disabled={!subject.trim() || sendMut.isPending}
                    onClick={() => sendMut.mutate('sent')}
                    className="h-9 rounded-lg bg-[#0B3C5D] px-4 text-xs font-bold text-white disabled:opacity-50 dark:bg-[#4FC3F7] dark:text-[#06202F]"
                  >
                    {tr('letter_send', lang)}
                  </button>
                </div>
              </div>
            </div>
          ) : selected ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EAF1F6] pb-3 dark:border-[#1C3D53]">
                <div>
                  <div className="font-mono text-xs font-bold text-[#0B3C5D] dark:text-[#4FC3F7]">
                    {selected.regNumber} · {tr(`letter_${selected.status}`, lang).toUpperCase()}
                  </div>
                  <h2 className="mt-1 text-lg font-extrabold">{selected.subject}</h2>
                  <div className="mt-1 text-xs text-[#5B7183] dark:text-[#92AAB9]">
                    {selected.senderName} ({(DEPARTMENTS as readonly string[]).includes(selected.senderDept) ? tr(`dept_${selected.senderDept}`, lang) : selected.senderDept}) → {selected.recipientDept === 'all' ? tr('all', lang) : (DEPARTMENTS as readonly string[]).includes(selected.recipientDept) ? tr(`dept_${selected.recipientDept}`, lang) : selected.recipientDept} · {formatTashkentTime(selected.createdAt)}
                  </div>
                  {selected.readAt && (
                    <div className="mt-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                      {tr('letter_read_by', lang)} {selected.readBy} · {formatTashkentTime(selected.readAt)}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-2 no-print">
                  <button
                    type="button"
                    onClick={() => downloadWithAuth(`/api/letters/${selected.id}/export-docx`, {}, `${selected.regNumber}.docx`).catch((e) => pushToast(e.message, 'error'))}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#D6E4EE] px-2.5 text-xs font-bold dark:border-[#1C3D53]"
                  >
                    <PeakIcon name="download" size={14} />
                    <span>{tr('export_docx', lang)}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#D6E4EE] px-2.5 text-xs font-bold dark:border-[#1C3D53]"
                  >
                    <PeakIcon name="print" size={14} />
                    <span>{tr('print', lang)}</span>
                  </button>
                  {canSend && selected.status !== 'closed' && (
                    <button
                      type="button"
                      onClick={() => closeMut.mutate(selected.id)}
                      className="h-8 rounded-lg border border-[#D6E4EE] px-2.5 text-xs font-bold dark:border-[#1C3D53]"
                    >
                      {tr('close', lang)}
                    </button>
                  )}
                </div>
              </div>

              <div className="rounded-lg border border-[#EAF1F6] bg-[#F3F8FB] p-4 dark:border-[#1C3D53] dark:bg-[#0A1D2B]">
                <SafeRichHtml html={selected.bodyHtml} />
              </div>

              {selected.attachments.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {selected.attachments.map((att) => (
                    <button
                      key={att.fileId}
                      type="button"
                      onClick={() => downloadAttachment(att.fileId)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#D6E4EE] px-3 py-1.5 text-xs font-semibold hover:bg-[#F3F8FB] dark:border-[#1C3D53]"
                    >
                      <PeakIcon name="download" size={13} />
                      <span>{att.name}</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Reply thread */}
              {selected.replies.length > 0 && (
                <div className="space-y-2 border-t border-[#EAF1F6] pt-3 dark:border-[#1C3D53]">
                  {selected.replies.map((r) => (
                    <div key={r.id} className="rounded-lg border border-[#EAF1F6] p-3 text-xs dark:border-[#1C3D53]">
                      <div className="font-bold text-[#0B3C5D] dark:text-[#4FC3F7]">
                        {r.senderName} ({tr(r.senderRole === 'hr' ? 'hr_role' : r.senderRole, lang)}) · {formatTashkentTime(r.createdAt)}
                      </div>
                      <div className="mt-1">
                        <SafeRichHtml html={r.bodyHtml} />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {canSend && selected.status !== 'closed' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    replyMut.mutate(selected.id);
                  }}
                  className="flex gap-2 border-t border-[#EAF1F6] pt-3 no-print dark:border-[#1C3D53]"
                >
                  <input
                    type="text"
                    required
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder={tr('letter_reply_placeholder', lang)}
                    className="h-9 flex-1 rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                  />
                  <button type="submit" className="h-9 rounded-lg bg-[#0B3C5D] px-4 text-xs font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]">
                    {tr('letter_reply_btn', lang)}
                  </button>
                </form>
              )}
            </div>
          ) : (
            <p className="py-12 text-center text-xs text-[#5B7183] dark:text-[#92AAB9]">{tr('no_data', lang)}</p>
          )}
        </div>
      </div>
    </div>
  );
}

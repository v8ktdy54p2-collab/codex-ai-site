import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  Cloud,
  Download,
  FlaskConical,
  LogIn,
  LogOut,
  MessageSquare,
  PanelLeftClose,
  Pencil,
  Plus,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import type { User } from '../firebase';
import type { Conversation } from '../types/chat';
import { CodexLogo } from './CodexLogo';

interface SidebarProps {
  conversations: Conversation[];
  activeId: string | null;
  isOpenDesktop: boolean;
  isOpenMobile: boolean;
  geminiConfigured: boolean | null;
  user: User | null;
  authReady: boolean;
  authLoading: boolean;
  authError: string | null;
  onSignIn: () => void;
  onSignOut: () => void;
  onCloseMobile: () => void;
  onToggleDesktop: () => void;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onRenameConversation: (id: string, title: string) => void;
  onDeleteConversation: (id: string) => void;
  onExportActive: () => void;
  onOpenSettings: () => void;
  activeSection?: 'chat' | 'sandbox';
  onOpenSandbox?: () => void;
}

interface DateGroup {
  label: string;
  items: Conversation[];
}

function groupConversationsByDate(list: Conversation[]): DateGroup[] {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const oneDayMs = 86400000;
  const startOfYesterday = startOfToday - oneDayMs;
  const startOfWeek = startOfToday - 7 * oneDayMs;

  const today: Conversation[] = [];
  const yesterday: Conversation[] = [];
  const week: Conversation[] = [];
  const older: Conversation[] = [];

  for (const conv of list) {
    if (conv.updatedAt >= startOfToday) {
      today.push(conv);
    } else if (conv.updatedAt >= startOfYesterday) {
      yesterday.push(conv);
    } else if (conv.updatedAt >= startOfWeek) {
      week.push(conv);
    } else {
      older.push(conv);
    }
  }

  const groups: DateGroup[] = [];
  if (today.length > 0) groups.push({ label: 'Сегодня', items: today });
  if (yesterday.length > 0) groups.push({ label: 'Вчера', items: yesterday });
  if (week.length > 0) groups.push({ label: 'Последние 7 дней', items: week });
  if (older.length > 0) groups.push({ label: 'Ранее', items: older });
  return groups;
}

export function Sidebar({
  conversations,
  activeId,
  isOpenDesktop,
  isOpenMobile,
  geminiConfigured,
  user,
  authReady,
  authLoading,
  authError,
  onSignIn,
  onSignOut,
  onCloseMobile,
  onToggleDesktop,
  onSelectConversation,
  onNewChat,
  onRenameConversation,
  onDeleteConversation,
  onExportActive,
  onOpenSettings,
  activeSection = 'chat',
  onOpenSandbox,
}: SidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const sorted = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt);
    if (!q) return sorted;
    return sorted.filter(
      (conv) =>
        (conv.title || '').toLowerCase().includes(q) ||
        conv.messages.some((m) => (m.content || '').toLowerCase().includes(q)),
    );
  }, [conversations, searchQuery]);

  const grouped = useMemo(
    () => groupConversationsByDate(filteredConversations),
    [filteredConversations],
  );

  const startRename = (conv: Conversation) => {
    setEditingId(conv.id);
    setDraftTitle(conv.title);
  };

  const commitRename = (id: string) => {
    const trimmed = draftTitle.trim();
    if (trimmed) {
      onRenameConversation(id, trimmed);
    }
    setEditingId(null);
  };

  const activeConversation = conversations.find((c) => c.id === activeId);

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[var(--cx-sidebar)] text-[var(--cx-text-body)] border-r border-[var(--cx-border)] pt-safe pb-safe">
      {/* Верхняя панель */}
      <div className="flex items-center justify-between gap-2 px-3 py-3 border-b border-[var(--cx-border)]">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          className="flex min-h-[44px] flex-1 items-center gap-2.5 rounded-xl px-2.5 text-left transition-colors hover:bg-[var(--cx-hover)] focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)]"
        >
          <CodexLogo size={24} className="shrink-0" />
          <span className="font-[family-name:var(--font-display)] text-base font-semibold tracking-tight text-[var(--cx-text)] whitespace-nowrap">
            CodexAi
          </span>
        </button>

        {/* Кнопка скрытия боковой панели на ПК */}
        <button
          type="button"
          onClick={onToggleDesktop}
          className="hidden md:inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-[var(--cx-text-muted)] transition-colors hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)] focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)]"
          aria-label="Свернуть боковую панель"
          title="Свернуть панель"
        >
          <PanelLeftClose className="h-4.5 w-4.5" />
        </button>

        {/* Кнопка закрытия меню на телефоне */}
        <button
          type="button"
          onClick={onCloseMobile}
          className="md:hidden inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[var(--cx-text-muted)] transition-colors hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)] focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)]"
          aria-label="Закрыть меню"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Кнопка нового чата и поиск */}
      <div className="space-y-2.5 px-3 pt-3 pb-2">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          className="flex min-h-[44px] w-full items-center justify-between rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] px-3.5 text-sm font-medium text-[var(--cx-text)] transition-all duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] hover:bg-[var(--cx-accent-soft-hover)] active:scale-[0.985] focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)] whitespace-nowrap"
        >
          <span className="flex items-center gap-2.5">
            <Plus className="h-4 w-4 text-[var(--cx-accent-text)] shrink-0" />
            <span>Новый чат</span>
          </span>
          <span className="hidden sm:inline font-mono text-[11px] text-[var(--cx-text-muted)]">⌘K</span>
        </button>

        {onOpenSandbox && (
          <button
            type="button"
            onClick={() => {
              onOpenSandbox();
              onCloseMobile();
            }}
            className={`flex min-h-[42px] w-full items-center justify-between rounded-xl border px-3.5 text-sm font-medium transition-all duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.985] focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)] whitespace-nowrap ${
              activeSection === 'sandbox'
                ? 'border-[var(--cx-accent-border)] bg-[var(--cx-active)] text-[var(--cx-text)]'
                : 'border-[var(--cx-border)] bg-[var(--cx-surface)] text-[var(--cx-text-body)] hover:border-[var(--cx-accent-border)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)]'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <FlaskConical className="h-4 w-4 text-[var(--cx-accent-text)] shrink-0" />
              <span>AI Sandbox</span>
            </span>
            <span className="text-[11px] font-mono text-[var(--cx-text-dim)]">3D</span>
          </button>
        )}

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--cx-text-dim)]" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Поиск по чатам..."
            aria-label="Поиск по истории чатов"
            className="min-h-[40px] w-full rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] pl-9 pr-3 text-base md:text-sm text-[var(--cx-text)] placeholder:text-[var(--cx-text-dim)] focus:border-[var(--cx-accent-border)] focus:outline-none"
          />
        </div>
      </div>

      {/* Список чатов */}
      <nav
        className="flex-1 overflow-y-auto px-2 py-2 space-y-4"
        aria-label="История чатов"
      >
        {grouped.length === 0 ? (
          <div className="px-3 py-8 text-center">
            <p className="text-xs text-[var(--cx-text-dim)]">
              {searchQuery
                ? 'Подходящие чаты не найдены.'
                : 'Здесь появится история ваших диалогов.'}
            </p>
          </div>
        ) : (
          grouped.map((group) => (
            <div key={group.label}>
              <div className="px-2.5 pb-1.5 text-xs font-medium text-[var(--cx-text-dim)]">
                {group.label}
              </div>
              <ul className="space-y-0.5">
                {group.items.map((conv) => {
                  const isActive = conv.id === activeId;
                  const isEditing = editingId === conv.id;

                  return (
                    <li key={conv.id} className="group relative">
                      {isEditing ? (
                        <div className="flex min-h-[44px] items-center gap-1 rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-input)] px-2">
                          <input
                            type="text"
                            value={draftTitle}
                            onChange={(e) => setDraftTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitRename(conv.id);
                              if (e.key === 'Escape') setEditingId(null);
                            }}
                            autoFocus
                            className="w-full bg-transparent text-base md:text-sm text-[var(--cx-text)] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => commitRename(conv.id)}
                            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-[var(--cx-accent-text)] hover:bg-[var(--cx-hover)]"
                            aria-label="Сохранить название чата"
                          >
                            <Check className="h-4 w-4" />
                          </button>
                        </div>
                      ) : (
                        <div
                          className={`flex min-h-[44px] items-center rounded-xl transition-colors ${
                            isActive
                              ? 'bg-[var(--cx-active)] text-[var(--cx-text)] border border-[var(--cx-border)]'
                              : 'text-[var(--cx-text-body)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)] border border-transparent'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              onSelectConversation(conv.id);
                              onCloseMobile();
                            }}
                            className="flex min-h-[44px] flex-1 items-center gap-2.5 overflow-hidden px-2.5 text-left text-sm focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)] rounded-xl"
                          >
                            <MessageSquare
                              className={`h-4 w-4 shrink-0 ${
                                isActive ? 'text-[var(--cx-accent-text)]' : 'text-[var(--cx-text-dim)]'
                              }`}
                            />
                            <span className="truncate">{conv.title}</span>
                          </button>

                          <div
                            className={`flex items-center pr-1 transition-opacity ${
                              isActive
                                ? 'opacity-100'
                                : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => startRename(conv)}
                              className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-[var(--cx-text-muted)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)]"
                              aria-label={`Переименовать ${conv.title}`}
                              title="Переименовать"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteConversation(conv.id)}
                              className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-[var(--cx-text-muted)] hover:bg-rose-500/15 hover:text-rose-500"
                              aria-label={`Удалить ${conv.title}`}
                              title="Удалить"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}
      </nav>

      {/* Нижние действия */}
      <div className="border-t border-[var(--cx-border)] px-3 py-2.5 space-y-1.5">
        {user ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-surface)] px-2.5 py-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <Cloud className="h-4 w-4 shrink-0 text-[var(--cx-accent-text)]" />
              <div className="min-w-0">
                <div className="truncate text-xs font-medium text-[var(--cx-text)]">
                  {user.displayName || user.email || 'Аккаунт Google'}
                </div>
                <div className="text-[11px] text-[var(--cx-accent-text)]">Вход сохранён · автосохранение</div>
              </div>
            </div>
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex min-h-[34px] min-w-[34px] shrink-0 items-center justify-center rounded-lg text-[var(--cx-text-muted)] transition-colors hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)]"
              aria-label="Выйти из аккаунта"
              title="Выйти"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        ) : !authReady ? (
          <div className="flex min-h-[44px] items-center gap-2.5 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] px-2.5 text-xs text-[var(--cx-text-muted)]">
            <Cloud className="h-4 w-4 shrink-0 animate-pulse text-[var(--cx-accent-text)]" />
            <span>Проверка Google-сессии...</span>
          </div>
        ) : (
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => {
                onSignIn();
              }}
              disabled={authLoading}
              className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] px-2.5 text-left transition-colors hover:bg-[var(--cx-accent-soft-hover)] disabled:opacity-60"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <LogIn className="h-4 w-4 shrink-0 text-[var(--cx-accent-text)]" />
                <span className="min-w-0">
                  <span className="block text-xs font-medium text-[var(--cx-text)]">
                    {authLoading ? 'Вход...' : 'Войти через Google'}
                  </span>
                  <span className="block truncate text-[11px] text-[var(--cx-text-muted)]">
                    Один вход — чаты сохраняются всегда
                  </span>
                </span>
              </span>
            </button>
            {authError && (
              <p className="px-1 text-[11px] leading-snug text-rose-500">{authError}</p>
            )}
          </div>
        )}

        {activeConversation && activeConversation.messages.length > 0 && (
          <button
            type="button"
            onClick={onExportActive}
            className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-2.5 text-sm text-[var(--cx-text-body)] transition-colors hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)] focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)] whitespace-nowrap"
          >
            <Download className="h-4 w-4 text-[var(--cx-text-muted)] shrink-0" />
            <span>Скачать в Markdown</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            onOpenSettings();
            onCloseMobile();
          }}
          className="flex min-h-[44px] w-full items-center justify-between rounded-xl px-2.5 text-sm text-[var(--cx-text-body)] transition-colors hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)] focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)] whitespace-nowrap"
        >
          <span className="flex items-center gap-2.5">
            <Settings className="h-4 w-4 text-[var(--cx-text-muted)] shrink-0" />
            <span>Настройки и вид</span>
          </span>
          <span className="text-xs text-[var(--cx-text-muted)]">
            {geminiConfigured === true
              ? 'Подключён'
              : geminiConfigured === false
                ? 'Нужен ключ'
                : 'Проверка...'}
          </span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside
        className={`hidden md:block shrink-0 transition-[width] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] overflow-hidden ${
          isOpenDesktop ? 'w-[272px]' : 'w-0'
        }`}
        aria-label="Боковая панель"
      >
        <div
          className={`h-full w-[272px] transition-[opacity,transform] duration-250 ease-[cubic-bezier(0.16,1,0.3,1)] ${
            isOpenDesktop ? 'opacity-100 translate-x-0' : 'opacity-0 -translate-x-3 pointer-events-none'
          }`}
        >
          {sidebarContent}
        </div>
      </aside>

      <AnimatePresence>
        {isOpenMobile && (
          <div className="fixed inset-0 z-50 flex md:hidden" role="dialog" aria-modal="true" aria-label="Меню чатов">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="fixed inset-0 bg-black/65 backdrop-blur-sm"
              onClick={onCloseMobile}
              aria-hidden="true"
            />
            <motion.div
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
              className="relative z-10 h-full w-[84vw] max-w-[310px] shadow-2xl"
            >
              {sidebarContent}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}

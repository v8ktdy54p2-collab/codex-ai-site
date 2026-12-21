import { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2, Cookie, ShieldCheck, X } from 'lucide-react';

export type ConsentStep = 'privacy' | 'cookies';

export interface ConsentModalProps {
  isOpen: boolean;
  step: ConsentStep;
  alreadyAccepted?: boolean;
  onAcceptPrivacy: () => void;
  onAcceptCookies: () => void;
  onBackToPrivacy: () => void;
  onClose: () => void;
}

export function ConsentModal({
  isOpen,
  step,
  alreadyAccepted = false,
  onAcceptPrivacy,
  onAcceptCookies,
  onBackToPrivacy,
  onClose,
}: ConsentModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const isPrivacyStep = step === 'privacy';

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="consent-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center overflow-hidden bg-black/72 pt-[max(0.75rem,env(safe-area-inset-top))] px-0 pb-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="consent-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              onClose();
            }
          }}
        >
          <motion.div
            key="consent-modal-panel"
            initial={{ opacity: 0, y: 20, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.97 }}
            transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
            className="flex w-full max-w-lg max-h-full sm:max-h-[90dvh] flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-surface)] text-[var(--cx-text)] shadow-2xl pb-safe will-change-transform"
          >
            {/* Шапка с индикатором шага */}
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--cx-border)] px-4 py-3.5 sm:px-5 sm:py-4">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] text-[var(--cx-accent-text)]">
                  {isPrivacyStep ? (
                    <ShieldCheck className="h-5 w-5" />
                  ) : (
                    <Cookie className="h-5 w-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--cx-text-muted)]">
                    {alreadyAccepted
                      ? 'Согласие оформлено'
                      : isPrivacyStep
                        ? 'Шаг 1 из 2'
                        : 'Шаг 2 из 2'}
                  </div>
                  <h2
                    id="consent-modal-title"
                    className="truncate font-[family-name:var(--font-display)] text-base sm:text-lg font-semibold text-[var(--cx-text)]"
                  >
                    {isPrivacyStep ? 'Политика конфиденциальности' : 'Мы используем Cookie'}
                  </h2>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[var(--cx-text-muted)] transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)] active:scale-95"
                aria-label="Закрыть окно"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Прогресс шагов */}
            {!alreadyAccepted && (
              <div className="grid grid-cols-2 gap-1.5 px-4 pt-3 sm:px-5" aria-hidden="true">
                <div className="h-1.5 rounded-full [background-image:linear-gradient(to_right,var(--cx-accent),var(--cx-accent-2))]" />
                <div
                  className={`h-1.5 rounded-full transition-colors duration-200 ${
                    isPrivacyStep
                      ? 'bg-[var(--cx-border-strong)]'
                      : '[background-image:linear-gradient(to_right,var(--cx-accent),var(--cx-accent-2))]'
                  }`}
                />
              </div>
            )}

            {/* Основное содержимое */}
            <div className="flex-1 overflow-y-auto cx-scroll-area px-4 py-4 sm:px-5 sm:py-5">
              <AnimatePresence mode="wait">
                {isPrivacyStep ? (
                  <motion.div
                    key="consent-step-privacy"
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 8 }}
                    transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                    className="space-y-3.5 text-sm leading-relaxed text-[var(--cx-text-body)]"
                  >
                    <p>
                      Прежде чем отправить первое сообщение в{' '}
                      <span className="font-semibold text-[var(--cx-text)]">CodexAi</span>,
                      пожалуйста, ознакомьтесь с условиями обработки данных и примите политику
                      конфиденциальности.
                    </p>

                    <div className="space-y-2.5 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-card)] p-3.5 text-xs sm:text-[13px] leading-relaxed">
                      <div className="flex items-start gap-2.5">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--cx-accent-text)]" />
                        <p>
                          <span className="font-medium text-[var(--cx-text)]">
                            Обработка запросов:
                          </span>{' '}
                          текст сообщений, прикреплённые файлы и голосовые запросы передаются на
                          сервер для генерации ответов ИИ и поиска информации.
                        </p>
                      </div>
                      <div className="flex items-start gap-2.5">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--cx-accent-text)]" />
                        <p>
                          <span className="font-medium text-[var(--cx-text)]">
                            Хранение истории:
                          </span>{' '}
                          без входа в аккаунт чаты, память и настройки хранятся только в вашем
                          браузере. При входе через Google они синхронизируются с вашим облачным
                          профилем.
                        </p>
                      </div>
                      <div className="flex items-start gap-2.5">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--cx-accent-text)]" />
                        <p>
                          <span className="font-medium text-[var(--cx-text)]">
                            Ваша безопасность:
                          </span>{' '}
                          не отправляйте в чат пароли, данные банковских карт и другие секретные
                          или особо чувствительные сведения.
                        </p>
                      </div>
                      <div className="flex items-start gap-2.5">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--cx-accent-text)]" />
                        <p>
                          <span className="font-medium text-[var(--cx-text)]">
                            Контроль данных:
                          </span>{' '}
                          вы в любой момент можете удалить историю переписки и записи памяти в
                          разделе «Настройки».
                        </p>
                      </div>
                    </div>

                    {alreadyAccepted ? (
                      <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-[var(--cx-text)]">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                        <span>Политика конфиденциальности и использование Cookie приняты.</span>
                      </div>
                    ) : (
                      <p className="text-xs text-[var(--cx-text-muted)]">
                        После принятия этого шага потребуется также подтвердить использование
                        Cookie.
                      </p>
                    )}
                  </motion.div>
                ) : (
                  <motion.div
                    key="consent-step-cookies"
                    initial={{ opacity: 0, x: 8 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -8 }}
                    transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                    className="space-y-3.5 text-sm leading-relaxed text-[var(--cx-text-body)]"
                  >
                    <p>
                      Мы используем Cookie и локальное хранилище браузера, чтобы{' '}
                      <span className="font-semibold text-[var(--cx-text)]">CodexAi</span> работал
                      быстро, стабильно и сохранял ваши настройки между визитами.
                    </p>

                    <div className="space-y-2.5 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-card)] p-3.5 text-xs sm:text-[13px] leading-relaxed">
                      <div className="flex items-start gap-2.5">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--cx-accent-text)]" />
                        <p>
                          <span className="font-medium text-[var(--cx-text)]">
                            Необходимые Cookie:
                          </span>{' '}
                          поддерживают работу сессии, входа через Google и запоминают ваш выбор
                          согласия.
                        </p>
                      </div>
                      <div className="flex items-start gap-2.5">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--cx-accent-text)]" />
                        <p>
                          <span className="font-medium text-[var(--cx-text)]">
                            Настройки и чаты:
                          </span>{' '}
                          сохраняют выбранную тему, цвет акцента, размер шрифта, параметры голоса,
                          память и переписку на вашем устройстве.
                        </p>
                      </div>
                    </div>

                    {alreadyAccepted ? (
                      <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-[var(--cx-text)]">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                        <span>Использование Cookie принято.</span>
                      </div>
                    ) : (
                      <p className="text-xs text-[var(--cx-text-muted)]">
                        Чтобы пользоваться чатом, вложениями и голосовым режимом, необходимо
                        принять Cookie.
                      </p>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Кнопки действий */}
            <div className="flex shrink-0 flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 border-t border-[var(--cx-border)] px-4 py-3.5 sm:px-5 sm:py-4">
              {alreadyAccepted ? (
                <>
                  <button
                    type="button"
                    onClick={isPrivacyStep ? onAcceptPrivacy : onBackToPrivacy}
                    className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-[var(--cx-border)] bg-[var(--cx-card)] px-4 text-sm font-medium text-[var(--cx-text-body)] transition-colors hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)]"
                  >
                    {isPrivacyStep ? 'Посмотреть Cookie' : 'Посмотреть политику'}
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="inline-flex min-h-[42px] items-center justify-center rounded-xl [background-image:linear-gradient(to_right,var(--cx-accent),var(--cx-accent-2))] px-5 text-sm font-medium text-[var(--cx-on-accent)] shadow-md [box-shadow:0_4px_12px_var(--cx-accent-glow)] transition-[filter,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:brightness-110 active:scale-[0.98]"
                  >
                    Закрыть
                  </button>
                </>
              ) : isPrivacyStep ? (
                <>
                  <button
                    type="button"
                    onClick={onClose}
                    className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-[var(--cx-border)] bg-[var(--cx-card)] px-4 text-sm font-medium text-[var(--cx-text-body)] transition-colors hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)]"
                  >
                    Не сейчас
                  </button>
                  <button
                    type="button"
                    onClick={onAcceptPrivacy}
                    className="inline-flex min-h-[42px] items-center justify-center rounded-xl [background-image:linear-gradient(to_right,var(--cx-accent),var(--cx-accent-2))] px-5 text-sm font-medium text-[var(--cx-on-accent)] shadow-md [box-shadow:0_4px_12px_var(--cx-accent-glow)] transition-[filter,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:brightness-110 active:scale-[0.98]"
                  >
                    Принять и продолжить
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={onBackToPrivacy}
                    className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-[var(--cx-border)] bg-[var(--cx-card)] px-4 text-sm font-medium text-[var(--cx-text-body)] transition-colors hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)]"
                  >
                    Назад
                  </button>
                  <button
                    type="button"
                    onClick={onAcceptCookies}
                    className="inline-flex min-h-[42px] items-center justify-center rounded-xl [background-image:linear-gradient(to_right,var(--cx-accent),var(--cx-accent-2))] px-5 text-sm font-medium text-[var(--cx-on-accent)] shadow-md [box-shadow:0_4px_12px_var(--cx-accent-glow)] transition-[filter,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:brightness-110 active:scale-[0.98]"
                  >
                    Принять Cookie
                  </button>
                </>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

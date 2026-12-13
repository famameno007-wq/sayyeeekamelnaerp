import React, { useState } from 'react';
import {
  WifiOff,
  RefreshCw,
  Clock,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Trash2,
  RotateCcw,
} from 'lucide-react';
import { OfflineQueueItem } from '../lib/offlineQueue';
import { Language, tr, formatDateTimeLocalized } from '../lib/i18n';

interface OfflineSyncBannerProps {
  browserOnline: boolean;
  queue: OfflineQueueItem[];
  isSyncing: boolean;
  cachedAt?: string | null;
  lang?: Language;
  onSyncAll: () => void;
  onRetryItem: (itemId: string) => void;
  onRemoveItem: (itemId: string) => void;
}

const getActionLabel = (type: string, lang: Language): string => {
  switch (type) {
    case 'CREATE_PARTY':
      return tr(lang, 'Nouveau Client', 'حريف جديد');
    case 'CREATE_OLIVE_RECEPTION':
      return tr(lang, 'Réception Olives', 'استلام زيتون');
    case 'CREATE_GRIGNON_SALE':
      return tr(lang, 'Vente Grignons', 'بيع فيتورة');
    case 'CREATE_SALES_VOUCHER':
      return tr(lang, 'Bon de Vente', 'وصل بيع');
    case 'CREATE_PURCHASE':
      return tr(lang, 'Achat Huilerie', 'عملية شراء');
    case 'CREATE_EXPENSE':
      return tr(lang, 'Dépense Caisse', 'مصروف صندوق');
    default:
      return type;
  }
};

export const OfflineSyncBanner: React.FC<OfflineSyncBannerProps> = ({
  browserOnline,
  queue,
  isSyncing,
  cachedAt,
  lang = 'fr',
  onSyncAll,
  onRetryItem,
  onRemoveItem,
}) => {
  const [expanded, setExpanded] = useState(false);

  const failedCount = queue.filter((q) => q.status === 'FAILED').length;
  const pendingCount = queue.length;

  // Hide completely when online and nothing in queue
  if (browserOnline && pendingCount === 0) {
    return null;
  }

  const cachedAtDisplay = cachedAt ? formatDateTimeLocalized(cachedAt, lang) : '';

  return (
    <div className="no-print mb-4 rounded-2xl border overflow-hidden erp-glass-card border-violet-300/15">
      <div
        className={`px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs ${
          !browserOnline
            ? 'bg-violet-950/50 text-violet-100'
            : failedCount > 0
              ? 'bg-rose-500/15 text-rose-100'
              : 'bg-amber-500/15 text-amber-100'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {!browserOnline ? (
            <WifiOff className="w-4 h-4 text-violet-300 shrink-0" />
          ) : failedCount > 0 ? (
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          ) : (
            <Clock className="w-4 h-4 text-amber-300 shrink-0" />
          )}

          <div className="min-w-0">
            <span className="font-bold block">
              {!browserOnline
                ? tr(
                    lang,
                    'Mode Hors-Ligne actif — Consultation & saisie locale activées',
                    'وضع العمل دون إنترنت مُفعّل — يمكنك المتابعة والتسجيل محلياً'
                  )
                : failedCount > 0
                  ? tr(
                      lang,
                      '{count} opération(s) hors-ligne en échec de synchronisation',
                      'تعذّر مزامنة {count} عملية مسجلة محلياً',
                      { count: failedCount }
                    )
                  : tr(
                      lang,
                      '{count} opération(s) hors-ligne en attente de synchronisation',
                      '{count} عملية مسجلة محلياً في انتظار المزامنة',
                      { count: pendingCount }
                    )}
            </span>
            <span className="text-[11px] opacity-80 block">
              {!browserOnline
                ? tr(
                    lang,
                    'Les nouveaux clients, réceptions, ventes grignons, achats et dépenses sont mis en file ({count} en attente){cache}.',
                    'يتم حفظ العمليات الجديدة محلياً ({count} في الانتظار){cache}.',
                    {
                      count: pendingCount,
                      cache: cachedAtDisplay ? ` · ${tr(lang, 'Cache du')} ${cachedAtDisplay}` : '',
                    }
                  )
                : tr(
                    lang,
                    'Connexion rétablie : vous pouvez synchroniser la file vers le serveur.',
                    'تم استرجاع الاتصال: يمكنك الآن مزامنة العمليات المحفوظة.'
                  )}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto justify-end">
          {browserOnline && pendingCount > 0 && (
            <button
              type="button"
              disabled={isSyncing}
              onClick={onSyncAll}
              className="min-h-[38px] px-3 py-1.5 bg-emerald-600/90 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-xl text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>
                {isSyncing
                  ? tr(lang, 'Synchronisation...', 'جاري المزامنة...')
                  : tr(lang, 'Synchroniser', 'مزامنة الآن')}
              </span>
            </button>
          )}

          {pendingCount > 0 && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="min-h-[38px] px-3 py-1.5 rounded-xl text-[11px] font-bold border border-violet-300/20 bg-white/[0.06] text-violet-100 hover:bg-white/[0.12] flex items-center gap-1 cursor-pointer transition"
            >
              <span>
                {tr(lang, 'File ({count})', 'قائمة الانتظار ({count})', {
                  count: pendingCount,
                })}
              </span>
              {expanded ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          )}
        </div>
      </div>

      {expanded && pendingCount > 0 && (
        <div className="divide-y divide-violet-300/10 bg-[#181429]/80 text-xs max-h-64 overflow-y-auto">
          {queue.map((item) => (
            <div
              key={item.id}
              className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-violet-400/[0.06]"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-400/25 font-mono text-[10px] font-bold text-violet-200">
                    {getActionLabel(item.type, lang)}
                  </span>
                  <span className="font-bold text-violet-50">{item.summary}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                      item.status === 'FAILED'
                        ? 'bg-rose-500/20 text-rose-200 border border-rose-400/30'
                        : item.status === 'SYNCING'
                          ? 'bg-sky-500/20 text-sky-200 border border-sky-400/30'
                          : 'bg-amber-500/20 text-amber-200 border border-amber-400/30'
                    }`}
                  >
                    {item.status === 'FAILED'
                      ? tr(lang, 'Échec', 'فشل')
                      : item.status === 'SYNCING'
                        ? tr(lang, 'Envoi...', 'جاري الإرسال...')
                        : tr(lang, 'En attente', 'في الانتظار')}
                  </span>
                </div>
                <span className="text-[10px] text-violet-300/65 font-mono block mt-0.5">
                  {tr(lang, 'Saisi le {date} par {operator}', undefined, {
                    date: formatDateTimeLocalized(item.createdAt, lang),
                    operator: item.operator,
                  })}
                  {item.lastError
                    ? ` · ${tr(lang, 'Erreur:')} ${item.lastError}`
                    : ''}
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {browserOnline && item.status !== 'SYNCING' && (
                  <button
                    type="button"
                    disabled={isSyncing}
                    onClick={() => onRetryItem(item.id)}
                    className="px-2 py-1 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 border border-emerald-400/30 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                    title={tr(lang, 'Synchroniser cet élément', 'مزامنة هذه العملية')}
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{tr(lang, 'Réessayer', 'إعادة المحاولة')}</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={item.status === 'SYNCING'}
                  onClick={() => onRemoveItem(item.id)}
                  className="p-1 hover:bg-rose-500/20 text-violet-300/60 hover:text-rose-300 border border-violet-300/15 rounded-lg cursor-pointer"
                  title={tr(lang, 'Supprimer de la file locale', 'حذف من القائمة المحلية')}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

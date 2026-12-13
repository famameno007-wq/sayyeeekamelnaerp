import React, { useState } from 'react';
import { 
  Save, 
  RotateCcw, 
  Download, 
  Upload, 
  ShieldCheck, 
  AlertTriangle, 
  CheckCircle2, 
  Database, 
  Clock, 
  HardDrive,
  FileCode,
  FileCheck
} from 'lucide-react';
import { BackupSnapshot, AppSettings } from '../types';
import { Language, tr, isRtlLang, formatDateTimeLocalized } from '../lib/i18n';
import { getLocalTodayIsoDate } from '../lib/dateUtils';

interface BackupManagerProps {
  backups: BackupSnapshot[];
  onCreateBackup: (desc?: string) => BackupSnapshot;
  onRestoreSnapshot: (snapshotId: string) => void;
  onRestoreJSON: (jsonString: string) => void;
  onExportSQLiteScript: () => string;
  onExportFullErpJSON?: () => string;
  onResetData: () => void;
  settings: AppSettings;
  lang?: Language;
}

export const BackupManager: React.FC<BackupManagerProps> = ({
  backups,
  onCreateBackup,
  onRestoreSnapshot,
  onRestoreJSON,
  onExportSQLiteScript,
  onExportFullErpJSON,
  onResetData,
  settings,
  lang = 'fr'
}) => {
  const isAr = isRtlLang(lang);
  const [successMsg, setSuccessMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [customDesc, setCustomDesc] = useState('');
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);

  const handleManualBackup = () => {
    setErrorMsg('');
    try {
      const snap = onCreateBackup(
        customDesc.trim() || tr(lang, 'Sauvegarde manuelle utilisateur', 'نسخة احتياطية يدوية')
      );
      setSuccessMsg(
        tr(
          lang,
          'Sauvegarde effectuée avec succès : {file} ({size} Ko)',
          'تم إنشاء النسخة الاحتياطية بنجاح: {file} ({size} ك.ب)',
          { file: snap.nomFichier, size: snap.tailleKo }
        )
      );
      setCustomDesc('');
    } catch (err: any) {
      setErrorMsg(err.message || tr(lang, 'Erreur de sauvegarde', 'خطأ أثناء النسخ الاحتياطي'));
    }
  };

  const handleDownloadJSON = (snapshot: BackupSnapshot) => {
    const blob = new Blob([snapshot.donneesJSON], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = snapshot.nomFichier;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadSQLite = () => {
    const sql = onExportSQLiteScript();
    const blob = new Blob([sql], { type: 'application/sql' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `oliverpa_dump_${getLocalTodayIsoDate()}.sql`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadFullErpJSON = () => {
    if (!onExportFullErpJSON) return;
    setErrorMsg('');
    try {
      const jsonStr = onExportFullErpJSON();
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const filename = `oliverpa_erp_full_backup_${getLocalTodayIsoDate()}.json`;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      setSuccessMsg(
        tr(lang, 'Sauvegarde complète ERP exportée : {name}', 'تم تصدير النسخة الشاملة لكل جداول المنظومة: {name}', {
          name: filename,
        })
      );
    } catch (err: any) {
      setErrorMsg(err?.message || tr(lang, "Erreur d'export complet ERP.", 'تعذر تصدير النسخة الشاملة.'));
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMsg('');
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const content = event.target?.result as string;
        onRestoreJSON(content);
        setSuccessMsg(
          tr(
            lang,
            "Fichier '{name}' restauré avec succès après contrôle d'intégrité.",
            "تمت استعادة الملف '{name}' بنجاح بعد فحص سلامة البيانات.",
            { name: file.name }
          )
        );
      } catch (err: any) {
        setErrorMsg(err.message || tr(lang, 'Fichier invalide ou corrompu.', 'ملف غير صالح أو تالف.'));
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleConfirmRestore = (id: string) => {
    setErrorMsg('');
    try {
      onRestoreSnapshot(id);
      setSuccessMsg(
        tr(
          lang,
          'La sauvegarde a été restaurée avec succès ! Une copie de sécurité a été créée préalablement.',
          'تمت استعادة النسخة الاحتياطية بنجاح مع إنشاء نسخة أمان مسبقة.'
        )
      );
      setConfirmRestoreId(null);
    } catch (err: any) {
      setErrorMsg(err.message || tr(lang, 'Erreur lors de la restauration', 'حدث خطأ أثناء الاستعادة'));
    }
  };

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="space-y-6">
      
      {/* Messages */}
      {successMsg && (
        <div className={`p-4 bg-emerald-500/15 ${isAr ? 'border-r-4 rounded-l-2xl' : 'border-l-4 rounded-r-2xl'} border-emerald-400 text-xs text-emerald-200 flex items-center justify-between border border-emerald-400/25`}>
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button onClick={() => setSuccessMsg('')} className="text-emerald-200 hover:text-white font-bold cursor-pointer">×</button>
        </div>
      )}

      {errorMsg && (
        <div className={`p-4 bg-rose-500/15 ${isAr ? 'border-r-4 rounded-l-2xl' : 'border-l-4 rounded-r-2xl'} border-rose-400 text-xs text-rose-200 flex items-center justify-between border border-rose-400/25`}>
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button onClick={() => setErrorMsg('')} className="text-rose-200 hover:text-white font-bold cursor-pointer">×</button>
        </div>
      )}

      {/* Cartes d'action Sauvegarde & Sécurité */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        
        {/* Création de sauvegarde immédiate */}
        <div className="erp-glass-card rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 flex items-center justify-center">
              <Save className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">
                {tr(lang, 'Créer une Sauvegarde Horodatée', 'إنشاء نسخة احتياطية مؤرّخة')}
              </h3>
              <p className="text-xs text-violet-300/65">
                {tr(
                  lang,
                  'Instantané complet de toutes les cuves, clients, mouvements et audits',
                  'لقطة كاملة لجميع الخزانات والحرفاء والحركات وسجل المراجعة'
                )}
              </p>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-violet-200/80 mb-1">
              {tr(lang, 'Description / Libellé de la sauvegarde (Facultatif)', 'وصف أو عنوان النسخة الاحتياطية (اختياري)')}
            </label>
            <input
              type="text"
              placeholder={tr(lang, 'ex: Fin de journée, avant inventaire mensuel...', 'مثال: نهاية اليوم، قبل الجرد الشهري...')}
              value={customDesc}
              onChange={(e) => setCustomDesc(e.target.value)}
              className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40 focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400 focus:outline-none"
            />
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2 pt-1">
            <button
              onClick={handleManualBackup}
              className="w-full sm:w-auto justify-center min-h-[42px] px-4 py-2 bg-emerald-600/90 hover:bg-emerald-500 text-white rounded-full text-xs font-bold shadow-xs transition active:scale-95 cursor-pointer flex items-center gap-1.5"
            >
              <Save className="w-4 h-4" />
              <span>{tr(lang, 'Sauvegarder Maintenant', 'حفظ نسخة الآن')}</span>
            </button>

            <button
              onClick={handleDownloadSQLite}
              className="w-full sm:w-auto justify-center min-h-[42px] px-4 py-2 border border-violet-300/18 bg-white/[0.06] hover:bg-white/[0.12] text-violet-100 rounded-full text-xs font-semibold cursor-pointer flex items-center gap-1.5 transition"
              title={tr(lang, "Génère un script d'export SQL compatible avec SQLite 3.x", 'توليد ملف تصدير SQL متوافق مع SQLite 3.x')}
            >
              <FileCode className="w-4 h-4 text-emerald-300" />
              <span>{tr(lang, 'Exporter Script SQLite (.sql)', 'تصدير سكريبت SQL (.sql)')}</span>
            </button>

            {onExportFullErpJSON && (
              <button
                onClick={handleDownloadFullErpJSON}
                className="w-full sm:w-auto justify-center min-h-[42px] px-4 py-2 border border-amber-400/30 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 rounded-full text-xs font-bold cursor-pointer flex items-center gap-1.5 transition"
                title={tr(
                  lang,
                  'Export JSON complet : stock, réceptions, trituration, malaxeurs, ventes, achats, finances & RH',
                  'تصدير شامل للاستقبال، العصر، المعاجن، المبيعات، المشتريات، المالية والموظفين'
                )}
              >
                <Download className="w-4 h-4 text-amber-300" />
                <span>{tr(lang, 'Exporter Backup Complet ERP (.json)', 'تصدير نسخة شاملة لكل المنظومة (.json)')}</span>
              </button>
            )}
          </div>
        </div>

        {/* Restauration depuis un fichier externe */}
        <div className="erp-glass-card rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-400/25 text-amber-300 flex items-center justify-center">
              <Upload className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">
                {tr(lang, 'Restaurer une Sauvegarde Externe', 'استعادة نسخة احتياطية خارجية')}
              </h3>
              <p className="text-xs text-violet-300/65">
                {tr(
                  lang,
                  "Contrôle d'intégrité strict avant application avec copie de secours automatique",
                  'فحص دقيق لسلامة البيانات قبل التطبيق مع نسخة أمان تلقائية'
                )}
              </p>
            </div>
          </div>

          <p className="text-xs text-violet-200/75">
            {tr(
              lang,
              "Sélectionnez un fichier JSON de sauvegarde précédemment exporté. Le système vérifie la conformité de chaque table et garantit qu'aucune donnée n'est perdue.",
              'اختر ملف JSON احتياطي تم تصديره مسبقاً. يتحقق النظام من مطابقة كل جدول لضمان عدم فقدان أي بيانات.'
            )}
          </p>

          <label className="w-full sm:w-auto justify-center min-h-[42px] inline-flex items-center gap-2 px-4 py-2 border border-amber-400/30 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 rounded-full text-xs font-bold cursor-pointer transition">
            <Upload className="w-4 h-4 text-amber-300" />
            <span>{tr(lang, 'Charger un fichier de sauvegarde (.json)', 'تحميل ملف نسخة احتياطية (.json)')}</span>
            <input
              type="file"
              accept=".json"
              onChange={handleFileUpload}
              className="hidden"
            />
          </label>
        </div>

      </div>

      {/* Emplacements & Chemins de Données */}
      <div className="erp-glass-card rounded-2xl p-4 text-xs space-y-2.5">
        <h4 className="font-bold text-white flex items-center gap-2">
          <HardDrive className="w-4 h-4 text-violet-300" />
          {tr(lang, 'Emplacements et Chemins des Données', 'أماكن ومسارات حفظ البيانات')}
        </h4>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-violet-200/80">
          <div>
            <span className="font-bold text-violet-100">
              {tr(lang, 'Stockage de Travail Actuel :', 'التخزين المحلي الفوري:')}
            </span>
            <div className="font-mono text-[11px] bg-[#151126]/80 p-2.5 rounded-xl border border-violet-300/12 mt-1 text-violet-200">
              {tr(
                lang,
                'Navigateur local (IndexedDB / LocalStorage) • Synchronisé en temps réel',
                'المتصفح المحلي (IndexedDB / LocalStorage) • مزامنة فورية'
              )}
            </div>
          </div>
          <div>
            <span className="font-bold text-violet-100">
              {tr(lang, 'Synchronisation & Exports (JSON / SQL / Excel) :', 'المزامنة والتصدير (JSON / SQL / Excel):')}
            </span>
            <div className="font-mono text-[11px] bg-[#151126]/80 p-2.5 rounded-xl border border-violet-300/12 mt-1 text-violet-200">
              {tr(
                lang,
                'Base Cloud sécurisée & fichiers portables téléchargeables (.json / .sql / .xlsx)',
                'قاعدة بيانات سحابية مؤمّنة مع ملفات تصدير محمولة (.json / .sql / .xlsx)'
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Historique Tournant des Sauvegardes Disponibles */}
      <div className="erp-glass-surface rounded-2xl p-4 sm:p-6 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-violet-300/12">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-violet-300" />
              {tr(
                lang,
                'Historique des Sauvegardes Automatiques et Manuelles ({count})',
                'سجل النسخ الاحتياطية التلقائية واليدوية ({count})',
                { count: backups.length }
              )}
            </h3>
            <p className="text-xs text-violet-300/65 mt-0.5">
              {tr(
                lang,
                'Chaque sauvegarde est vérifiée et prête pour une restauration instantanée',
                'كل نسخة تم التحقق من سلامتها وجاهزة للاستعادة الفورية'
              )}
            </p>
          </div>
        </div>

        <div className="divide-y divide-violet-300/10">
          {backups.map(snap => {
            const isConfirming = confirmRestoreId === snap.id;

            return (
              <div key={snap.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 hover:bg-violet-400/[0.06] px-2.5 rounded-xl transition">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-white/[0.08] border border-violet-300/15 flex items-center justify-center text-violet-200 shrink-0">
                    <Database className="w-4 h-4 text-violet-300" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono font-bold text-xs text-white truncate max-w-[200px] sm:max-w-none">{snap.nomFichier}</span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/[0.08] text-violet-200 border border-violet-300/15">
                        {snap.tailleKo} {tr(lang, 'Ko', 'ك.ب')}
                      </span>
                    </div>
                    <div className="text-xs text-violet-100 mt-0.5 font-medium">
                      {snap.description}
                    </div>
                    <div className="text-[11px] text-violet-300/55 mt-0.5 font-mono">
                      <span dir="ltr">{formatDateTimeLocalized(snap.date, lang)}</span> &bull;{' '}
                      {tr(
                        lang,
                        '{cuves} cuves, {clients} clients, {moves} mouvements',
                        '{cuves} خزانات، {clients} حرفاء، {moves} حركة',
                        { cuves: snap.nbCuves, clients: snap.nbClients, moves: snap.nbMouvements }
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  <button
                    onClick={() => handleDownloadJSON(snap)}
                    className="flex-1 sm:flex-initial justify-center min-h-[38px] px-3 py-1.5 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 rounded-full text-violet-100 text-xs font-semibold flex items-center gap-1 cursor-pointer transition"
                    title={tr(lang, 'Télécharger le fichier JSON sur votre ordinateur', 'تحميل ملف JSON على جهازك')}
                  >
                    <Download className="w-3.5 h-3.5 text-violet-300" />
                    <span>{tr(lang, 'Télécharger', 'تحميل')}</span>
                  </button>

                  {isConfirming ? (
                    <div className="flex flex-wrap items-center gap-1.5 bg-rose-500/15 p-1.5 rounded-2xl sm:rounded-full border border-rose-400/25 w-full sm:w-auto justify-center">
                      <span className="text-xs text-rose-200 font-bold px-1.5">
                        {tr(lang, 'Confirmer ?', 'تأكيد؟')}
                      </span>
                      <button
                        onClick={() => handleConfirmRestore(snap.id)}
                        className="min-h-[34px] px-3 py-1 bg-rose-600/90 text-white rounded-full text-[11px] font-bold hover:bg-rose-500 cursor-pointer"
                      >
                        {tr(lang, 'Oui, Restaurer', 'نعم، استعادة')}
                      </button>
                      <button
                        onClick={() => setConfirmRestoreId(null)}
                        className="min-h-[34px] px-3 py-1 bg-white/[0.08] text-violet-100 rounded-full text-[11px] cursor-pointer"
                      >
                        {tr(lang, 'Annuler', 'إلغاء')}
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setConfirmRestoreId(snap.id)}
                      className="flex-1 sm:flex-initial justify-center min-h-[38px] px-3.5 py-1.5 border border-amber-400/30 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 rounded-full text-xs font-bold flex items-center gap-1 cursor-pointer transition"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-amber-300" />
                      <span>{tr(lang, 'Restaurer', 'استعادة')}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

    </div>
  );
};

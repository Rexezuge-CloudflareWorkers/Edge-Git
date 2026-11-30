import { useTranslation } from 'react-i18next';
import { NoticeBar as KitNoticeBar } from '@rexezuge/web';
import type { Notice } from '@rexezuge/web';

/**
 * The notice bar is the kit's; the two accessible names are this app's strings.
 */
export function NoticeBar({ notice }: { notice: Notice | null }) {
  const { t } = useTranslation();
  return <KitNoticeBar notice={notice} statusLabels={{ success: t('common.success', 'Success'), error: t('common.error', 'Error') }} />;
}

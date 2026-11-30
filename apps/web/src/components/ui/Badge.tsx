import '../../lib/utils';
import { useTranslation } from 'react-i18next';
import { Badge } from '@rexezuge/web';

// The status pill is the kit's (`@rexezuge/web`); what stays here is this repo's domain wrappers around it.

export type { BadgeVariant } from '@rexezuge/web';

export function VisibilityBadge({ isPrivate }: { isPrivate: boolean }) {
  const { t } = useTranslation();
  return (
    <Badge variant={isPrivate ? 'warning' : 'success'}>{isPrivate ? t('repos.private', 'Private') : t('repos.public', 'Public')}</Badge>
  );
}

export function IssueStatusBadge({ status }: { status: string }) {
  const { t } = useTranslation();
  return (
    <Badge variant={status === 'open' ? 'success' : 'neutral'}>
      {status === 'open' ? t('repos.open', 'Open') : t('repos.closed', 'Closed')}
    </Badge>
  );
}

export function PullStatusBadge({ status }: { status: string }) {
  const { t } = useTranslation();
  if (status === 'merged') return <Badge variant="info">{t('pulls.merged', 'Merged')}</Badge>;
  return (
    <Badge variant={status === 'open' ? 'success' : 'neutral'}>
      {status === 'open' ? t('repos.open', 'Open') : t('repos.closed', 'Closed')}
    </Badge>
  );
}

export { Badge } from '@rexezuge/web';

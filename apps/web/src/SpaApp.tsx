import { useState } from 'react';
import { useMatch } from 'react-router-dom';
import { useCurrentUser, useNotice, useSpaLanguage } from '@rexezuge/web';
import { useTranslation } from 'react-i18next';
import { Header } from './components/layout/Header';
import { NoticeBar } from './components/layout/NoticeBar';
import { SpaViewRouter } from './components/layout/SpaViewRouter';
import { SUPPORTED_LANGUAGES, LANGUAGE_STORAGE_KEY, spaI18n } from './i18n';
import { resolveSessionStatus } from './lib/session';
import { currentUserClient } from './services/userService';
import type { CurrentUser } from './types';

function TopHeader({ userEmail, username }: { userEmail: string | null; username?: string | null }) {
  // The marketing/global header is root-only: every other route renders a
  // contextual `ContextBar` instead, so the top anchor never moves pages.
  const isRootPage = useMatch('/') !== null;
  if (!isRootPage) return null;
  return <Header userEmail={userEmail} username={username} />;
}

export default function SpaApp() {
  const { notice, showNotice } = useNotice();
  const session = useCurrentUser<CurrentUser>(currentUserClient);
  // A profile or language change returns the updated account; it replaces the
  // loaded one rather than re-fetching, so the shell does not flash its spinner.
  const [updatedUser, setUser] = useState<CurrentUser | null>(null);
  const user = updatedUser ?? session.user;
  const sessionStatus = resolveSessionStatus({ hasUser: user !== null, loading: session.loading, error: session.error });
  const { t } = useTranslation();
  // The language flow is the kit's: detection (backend `preferredLanguage`, then localStorage, then the browser), bundle
  // loading, `<html lang>` and local persistence. The API does not store a preferred language, so there is no `persist`.
  const {
    language,
    status: languageStatus,
    pending: languagePending,
    changeLanguage,
  } = useSpaLanguage({
    supported: SUPPORTED_LANGUAGES,
    storageKey: LANGUAGE_STORAGE_KEY,
    preferred: user?.preferredLanguage ?? null,
    runtime: spaI18n,
  });
  const handleLanguageChange = (tag: string) => {
    void changeLanguage(tag).then((saved) => {
      if (!saved) showNotice('error', t('errors.languageSaveFailed', 'Unable To Save Language.'));
    });
  };

  const ownerFromEmail = user ? user.email.split('@', 1)[0] : '';
  const defaultOwner = user?.username?.trim() ? user.username : ownerFromEmail;

  return (
    <div className="min-h-screen bg-[var(--color-surface-base)] text-[var(--color-text-primary)]">
      <TopHeader userEmail={user?.email ?? null} username={user?.username ?? null} />
      {notice && <NoticeBar notice={notice} />}

      <SpaViewRouter
        user={user}
        setUser={setUser}
        sessionStatus={sessionStatus}
        onRetrySession={session.reload}
        showNotice={showNotice}
        defaultOwner={defaultOwner}
        language={languageStatus === 'error' ? null : language}
        onLanguageChange={handleLanguageChange}
        languageDisabled={languagePending || languageStatus !== 'ready'}
      />
    </div>
  );
}

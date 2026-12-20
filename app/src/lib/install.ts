// Installing Fieldtrace as an app (home screen / desktop), and noticing app updates.
import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

let deferred: BeforeInstallPromptEvent | null = null;
let updated = false;
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

/** Call once at start-up, before React renders, so the browser's install offer isn't missed. */
export function listenForInstall() {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e as BeforeInstallPromptEvent; notify(); });
  window.addEventListener('appinstalled', () => { deferred = null; try { localStorage.setItem('ft-installed', '1'); } catch { /* private mode */ } notify(); });
}

/** Call after registering the service worker: a new version taking over means the app has been updated. */
export function listenForUpdates() {
  if (!('serviceWorker' in navigator)) return;
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) { updated = true; notify(); } });
}

export const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isAndroid = () => /android/i.test(navigator.userAgent);
export const isTouch = () => window.matchMedia?.('(pointer: coarse)').matches ?? false;

export function useInstall() {
  const [, tick] = useState(0);
  useEffect(() => { const f = () => tick((n) => n + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  return {
    canPrompt: !!deferred,
    standalone: isStandalone(),
    updated,
    async install() {
      if (!deferred) return false;
      await deferred.prompt();
      const { outcome } = await deferred.userChoice;
      deferred = null; notify();
      return outcome === 'accepted';
    },
  };
}

const DISMISS = 'ft-install-dismissed';
export const installDismissed = () => { try { return !!localStorage.getItem(DISMISS); } catch { return false; } };
export const dismissInstall = () => { try { localStorage.setItem(DISMISS, new Date().toISOString()); } catch { /* private mode */ } };

import type { ModuleKey } from '../lib/supabase';
import { useSession } from '../lib/session';

export function Placeholder({ title, note }: { title: string; note?: string }) {
  return <section><h1>{title}</h1><p className="muted">{note ?? 'Coming in a later build stage.'}</p></section>;
}

// Wraps a module page: shows an upgrade notice if the company hasn't licensed it.
export function ModuleGate({ module, title, children }: { module: ModuleKey; title: string; children: React.ReactNode }) {
  const { hasModule, mode } = useSession();
  if (!hasModule(module)) {
    return (
      <section>
        <h1>{title}</h1>
        <div className="card locked-card">
          <p><strong>{title}</strong> isn't part of your licence.</p>
          <p className="muted">{mode === 'hosted'
            ? 'To add it, your admin can contact DS Technical.'
            : 'To add it, your admin can ask DS Technical for a licence key that includes it, then paste it under Admin → Licence.'} Anything already recorded stays readable.</p>
        </div>
      </section>
    );
  }
  return <>{children}</>;
}

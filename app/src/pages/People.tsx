import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';

interface Auth {
  member_id: string; full_name: string; method_code: string; level: number;
  qualification_status: 'current' | 'expiring' | 'expired';
  qualification_expires_on: string | null; eye_test_ok: boolean; eye_test_expires_on: string | null;
  suspended: boolean; authorised: boolean;
}

// Live technique authorisations, worked out by the database from expiry dates.
export default function People() {
  const { current } = useSession();
  const [rows, setRows] = useState<Auth[]>([]);

  useEffect(() => {
    if (!current) return;
    supabase.from('technician_authorisations').select('*')
      .eq('company_id', current.company_id).order('full_name')
      .then(({ data }) => setRows((data ?? []) as Auth[]));
  }, [current]);

  const byTech = new Map<string, Auth[]>();
  rows.forEach((r) => byTech.set(r.full_name, [...(byTech.get(r.full_name) ?? []), r]));

  return (
    <section>
      <h1>Technicians</h1>
      <p className="muted">Authorisation updates itself the day a qualification, VoC or eye test expires.</p>
      {byTech.size === 0 && <p className="empty">No technicians with qualifications yet.</p>}
      {[...byTech].map(([name, list]) => (
        <div className="card" key={name}>
          <h3>{name}</h3>
          <div className="chips">
            {list.map((a) => (
              <span key={a.method_code} className={`chip ${a.authorised ? (a.qualification_status === 'expiring' ? 'amber' : 'ok') : 'bad'}`}
                title={`Cert expires ${a.qualification_expires_on ?? '—'} · Eye test ${a.eye_test_ok ? 'OK' : 'not current'}${a.suspended ? ' · suspended' : ''}`}>
                {a.method_code} L{a.level}
              </span>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

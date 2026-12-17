// Company branding on issued documents (from the frozen snapshot).
import { useFileUrl } from '../lib/files';

export interface BrandCompany { name: string; logo_path?: string; brand_colour?: string; footer?: string; accreditation?: { text: string; logo_path?: string } }

/** Style for the paper: the brand colour as a CSS variable. */
export const brandStyle = (c: BrandCompany) => (c.brand_colour ? { ['--brand' as string]: c.brand_colour } : undefined);

/** Logo if there is one, otherwise the company name. */
export function BrandName({ c }: { c: BrandCompany }) {
  const { url, failed } = useFileUrl(c.logo_path);
  if (c.logo_path && !failed) return url ? <img className="p-logo" src={url} alt={c.name} /> : <div className="p-logo-wait" aria-label={c.name} />;
  return <div className="p-company">{c.name}</div>;
}

export function Accreditation({ c }: { c: BrandCompany }) {
  const { url } = useFileUrl(c.accreditation?.logo_path);
  if (!c.accreditation) return null;
  return <div className="p-accred">{c.accreditation.logo_path && url && <img src={url} alt="Accreditation mark" />}<span>{c.accreditation.text}</span></div>;
}

export const DocFooter = ({ c }: { c: BrandCompany }) => (c.footer ? <div className="p-docfoot">{c.footer}</div> : null);

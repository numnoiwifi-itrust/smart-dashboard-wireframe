// Provider logos — official files, original colours kept (never recoloured or inverted by the theme).
// Files in ./assets/logos/ are the copies Team 1 took from the providers' own websites
// (see assets/logos/SOURCES.md). They sit on a white "logo plate" in both Light and Dark mode so the
// original colours stay legible. The standalone build inlines them as data: URIs via window.SMART_TOLL_LOGOS.
export const LOGO_FILES = {
  easypass: { src: './assets/logos/easy-pass.svg', alt: 'Thai Easy Pass — การทางพิเศษแห่งประเทศไทย' },
  mpass: { src: './assets/logos/m-pass.png', alt: 'Thai M-PASS — กรมทางหลวง', crop: true },
  mflow: { src: './assets/logos/m-flow.svg', alt: 'M-Flow — กรมทางหลวง' },
};

const srcOf = (p) => globalThis.SMART_TOLL_LOGOS?.[p] ?? LOGO_FILES[p]?.src;

/** The M-Pass file is the portal header banner: show only the wordmark area (x 403–919 of 1709 px). */
export function logoHtml(provider, { size = 'lg' } = {}) {
  const f = LOGO_FILES[provider];
  if (!f) return '';
  const img = `<img src="${srcOf(provider)}" alt="${f.alt}" draggable="false">`;
  return `<span class="logo-plate ${size}${f.crop ? ' crop-mpass' : ''}" data-logo="${provider}">${f.crop ? `<span class="crop">${img}</span>` : img}</span>`;
}

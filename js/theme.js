// Theme list and switching. The choice is kept in localStorage (read before
// first paint by the inline script in index.html) and in settings (so backups keep it).

export const DEFAULT_THEME = 'cloud';

export const THEMES = [
  { id: 'cloud', name: 'Cloud Dancer', desc: 'Soft white, caramel and cocoa', look: 'plain', colors: ['#C99A6B', '#F0EEE9', '#4A3A33', '#F28A5B'], bar: '#F0EEE9' },
  { id: 'luxury', name: 'Quiet Luxury', desc: 'Ink black, gold and champagne', look: 'plain', colors: ['#1A1817', '#4A3F33', '#F0EEE9', '#C9A227'], bar: '#F0EEE9' },
  { id: 'aqua', name: 'Aqua Splash', desc: 'Navy, aqua and marigold', look: 'plain', colors: ['#1F3A5F', '#85CED1', '#F5F0E6', '#F2A541'], bar: '#F5F0E6' },
  { id: 'mocha', name: 'Mocha Mousse', desc: 'Mocha, walnut and peach', look: 'plain', colors: ['#A47864', '#F1E3D6', '#5C4033', '#E39B7B'], bar: '#F7F1EA' },
  { id: 'indigo', name: 'Indigo + Sand', desc: 'Indigo, warm sand and ochre', look: 'plain', colors: ['#3730A3', '#EDE3D2', '#312E81', '#E8A33D'], bar: '#F6F1E9' },
  { id: 'endurance', name: 'Endurance', desc: 'Navy and orange on white', look: 'plain', colors: ['#1D3557', '#3A6EA5', '#F4F6F9', '#FF7B00'], bar: '#F4F6F9' },
  { id: 'classic', name: 'Classic teal', desc: 'The original look, with dark mode', look: 'classic', colors: ['#0f9d8a', '#0c7f80', '#f4f8f7', '#12262b'], bar: null }
];

const byId = (id) => THEMES.find((t) => t.id === id) ?? THEMES.find((t) => t.id === DEFAULT_THEME);

export const currentTheme = () => document.documentElement.dataset.theme || DEFAULT_THEME;

export const applyTheme = (id) => {
  const t = byId(id);
  const root = document.documentElement;
  root.dataset.theme = t.id;
  root.dataset.look = t.look;
  try { localStorage.setItem('th-theme', t.id); } catch { /* private mode */ }
  // Status bar colour: plain themes are light only; classic follows the phone.
  const metas = document.querySelectorAll('meta[name="theme-color"]');
  metas.forEach((m) => {
    if (!m.dataset.orig) m.dataset.orig = m.content;
    m.content = t.bar ?? m.dataset.orig;
  });
  return t.id;
};

export const themePickerHtml = (selected, h) => `
  <div class="themes" role="radiogroup" aria-label="Theme">
    ${THEMES.map((t) => `
      <label>
        <input type="radio" name="theme" value="${t.id}" ${t.id === selected ? 'checked' : ''}>
        <span class="tp">
          <i style="background:linear-gradient(135deg, ${t.colors[0]}, ${t.colors[1]})"></i>
          <b>${h(t.name)}</b>
          <small>${h(t.desc)}</small>
          <span class="sw">${t.colors.map((c) => `<u style="background:${c}"></u>`).join('')}</span>
        </span>
      </label>`).join('')}
  </div>`;

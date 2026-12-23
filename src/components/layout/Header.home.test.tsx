import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push() {}, back() {}, replace() {} }) }));
vi.mock('@/src/components/brand/BrandLockup', () => ({ BrandLockup: () => <span data-brand /> }));

import Header from './Header';

describe('Header — the Home variant', () => {
  it('keeps the logo, bell and profile; drops search, the visible title and the profile ring', () => {
    const html = renderToStaticMarkup(<Header variant="home" title="ภาพรวม" />);
    expect(html).toContain('data-brand');
    expect(html).toContain('การแจ้งเตือน');
    expect(html).toContain('aria-label="โปรไฟล์"');
    expect(html).not.toContain('aria-label="ค้นหา"');
    expect(html).not.toContain('ค้นหาหุ้น...');
    expect(html).not.toContain('border-[var(--accent)]');
    // The title is still there for screen readers.
    expect(html).toMatch(/class="sr-only"><h2[^>]*>ภาพรวม<\/h2>/);
  });

  it('leaves every other page\'s header as it was', () => {
    const html = renderToStaticMarkup(<Header title="เครื่องมือ" />);
    expect(html).toContain('aria-label="ค้นหา"');
    expect(html).toContain('border-2 border-[var(--accent)]');
  });
});

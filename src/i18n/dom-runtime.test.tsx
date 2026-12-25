// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startDomTranslation } from './dom-runtime';
import { createTranslator } from './translate';

const translate = createTranslator({
  บันทึก: 'Save', ลบ: 'Delete', มี: 'has', หุ้น: 'stocks', ค้นหาหุ้น: 'Search stocks', 'ลบ {0} ไหม': 'Delete {0}?', ไทย: 'Thai',
});
const settle = () => act(async () => { await Promise.resolve(); });

let container: HTMLDivElement;
let root: Root | null = null;
let stop: (() => void) | null = null;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
});
afterEach(() => {
  stop?.();
  stop = null;
  act(() => root?.unmount());
  root = null;
  container.remove();
  vi.restoreAllMocks();
});

async function show(element: React.ReactNode) {
  root = createRoot(container);
  await act(async () => root!.render(element));
  stop = startDomTranslation(translate);
}

describe('the English display', () => {
  it('changes the text in place and follows React when it updates', async () => {
    let set: (value: string) => void = () => {};
    function Label() {
      const [text, setText] = useState('บันทึก');
      set = setText;
      return <button title="ค้นหาหุ้น">{text}</button>;
    }
    await show(<Label />);
    const button = container.querySelector('button')!;
    const node = button.firstChild;
    expect(button.textContent).toBe('Save');
    expect(button.title).toBe('Search stocks');
    act(() => set('ลบ'));
    await settle();
    expect(button.textContent).toBe('Delete');
    act(() => set('บันทึก'));
    await settle();
    expect(button.textContent).toBe('Save');
    expect(button.firstChild).toBe(node);
  });

  it('puts the spaces English needs between adjoining values', async () => {
    await show(<p>มี{5}หุ้น</p>);
    expect(container.textContent).toBe('has 5 stocks');
  });

  it('translates what is added later', async () => {
    await show(<ul />);
    await act(async () => root!.render(<ul><li>ลบ</li></ul>));
    await settle();
    expect(container.textContent).toBe('Delete');
  });

  it('never touches what the reader typed, or what an option submits', async () => {
    await show(<form><input defaultValue="หุ้น" /><textarea defaultValue="หุ้น" /><select><option>ไทย</option></select></form>);
    expect(container.querySelector('input')!.value).toBe('หุ้น');
    expect(container.querySelector('textarea')!.value).toBe('หุ้น');
    expect(container.querySelector('option')!.textContent).toBe('Thai');
    expect(container.querySelector('select')!.value).toBe('ไทย');
  });

  it('shows the original headline where there is one', async () => {
    await show(<h1 data-en="Apple beats estimates">แอปเปิลกำไรดีกว่าคาด</h1>);
    expect(container.textContent).toBe('Apple beats estimates');
  });

  it('waits for hydration, so React never sees a mismatch', async () => {
    const App = () => <p title="ค้นหาหุ้น">บันทึก</p>;
    container.innerHTML = renderToString(<App />);
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive');
    stop = startDomTranslation(translate);
    expect(container.textContent).toBe('บันทึก');
    const onRecoverableError = vi.fn();
    await act(async () => { root = hydrateRoot(container, <App />, { onRecoverableError }); });
    await vi.waitFor(() => expect(container.textContent).toBe('Save'));
    expect(container.querySelector('p')!.title).toBe('Search stocks');
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it('asks in English and puts window.confirm back afterwards', async () => {
    const confirm = vi.fn(() => true);
    window.confirm = confirm;
    await show(<p />);
    window.confirm('ลบ AAPL ไหม');
    expect(confirm).toHaveBeenCalledWith('Delete AAPL?');
    stop!();
    stop = null;
    expect(window.confirm).toBe(confirm);
  });
});

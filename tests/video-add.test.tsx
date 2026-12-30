/**
 * The add-a-video form (SPEC §7 Video), live in the fake DOM: a link whose
 * write fails is back in its box with its start, unless the next one is
 * already there; and a drag along its field never reaches the technique's
 * page, which would turn it to the next technique.
 */
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddVideoField } from '../src/app/ui/video/AddVideoField';
import { VIDEO_COPY } from '../src/app/ui/video/videoCopy';
import { installFakeDom, reactProps, type FakeElement } from './helpers/fakeDom';

const data = vi.hoisted(() => ({
  /** Settles the write under way, one way or the other. */
  settle: null as { stored: () => void; failed: () => void } | null,
  toasts: [] as string[],
}));

vi.mock('../src/app/db/repo', () => ({
  addMedia: () =>
    new Promise<void>((resolve, reject) => {
      data.settle = { stored: resolve, failed: () => reject(new Error('full')) };
    }),
}));
vi.mock('../src/app/ui/kit/Toast', () => ({
  toast: (message: string) => void data.toasts.push(message),
}));

const LINK = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const NEXT = 'https://cdn.example.com/clips/kimura.mp4';

async function form() {
  const dom = installFakeDom();
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  await act(async () => root.render(<AddVideoField owner={{ kind: 'technique', id: 'kimura' }} />));
  const all = (): FakeElement[] => [...container.walk()];
  const inputs = (): FakeElement[] => all().filter((el) => el.localName === 'input');
  const type = async (el: FakeElement | undefined, value: string): Promise<void> => {
    if (el === undefined) throw new Error('no box');
    await act(async () => {
      (reactProps(el).onChange as (e: unknown) => void)({ target: { value } });
    });
  };
  const formEl = (): FakeElement => {
    const el = all().find((e) => e.localName === 'form');
    if (el === undefined) throw new Error('no form');
    return el;
  };
  return {
    /** What the boxes hold: the link's, then its start's once there is a link. */
    boxes: (): unknown[] => inputs().map((el) => reactProps(el).value),
    typeLink: (value: string) => type(inputs()[0], value),
    typeStart: (value: string) => type(inputs()[1], value),
    add: () =>
      act(async () => {
        (reactProps(formEl()).onSubmit as (e: unknown) => void)({
          preventDefault: () => undefined,
        });
      }),
    /** Ctrl + Enter in it: whether the form took it, or left it to what is around. */
    chord: async (): Promise<boolean> => {
      const preventDefault = vi.fn();
      const stopPropagation = vi.fn();
      await act(async () => {
        (reactProps(formEl()).onKeyDown as (e: unknown) => void)({
          key: 'Enter',
          ctrlKey: true,
          metaKey: false,
          nativeEvent: { isComposing: false },
          preventDefault,
          stopPropagation,
        });
      });
      expect(preventDefault.mock.calls.length).toBe(stopPropagation.mock.calls.length);
      return stopPropagation.mock.calls.length > 0;
    },
    settle: (how: 'stored' | 'failed') => act(async () => data.settle?.[how]()),
    touch: (how: 'onTouchStart' | 'onTouchEnd'): boolean => {
      let isStopped = false;
      (reactProps(formEl())[how] as (e: unknown) => void)({
        stopPropagation: () => {
          isStopped = true;
        },
      });
      return isStopped;
    },
    done: async (): Promise<void> => {
      await act(async () => root.unmount());
      dom.uninstall();
    },
  };
}

afterEach(() => {
  data.settle = null;
  data.toasts = [];
});

describe('AddVideoField', () => {
  it('a write that fails brings the link back, with its start', async () => {
    const view = await form();
    await view.typeLink(LINK);
    await view.typeStart('1:30');
    await view.add();
    expect(view.boxes()).toEqual(['']);
    await view.settle('failed');
    expect(view.boxes()).toEqual([LINK, '1:30']);
    expect(data.toasts).toEqual([VIDEO_COPY.addFailed]);
    // Pressed again, stored this time: the box is empty for the next one.
    await view.add();
    await view.settle('stored');
    expect(view.boxes()).toEqual(['']);
    await view.done();
  });

  it('never over the next link, already in the box', async () => {
    const view = await form();
    await view.typeLink(LINK);
    await view.add();
    await view.typeLink(NEXT);
    await view.settle('failed');
    expect(view.boxes()[0]).toBe(NEXT);
    await view.done();
  });

  // In an editor the key saved the card and closed it, the link never added (review 2026-12-30).
  it('Ctrl or ⌘ + Enter is its Add once there is a link; before, the Save of the editor around it', async () => {
    const view = await form();
    expect(await view.chord()).toBe(false);
    expect(data.settle).toBeNull();
    await view.typeLink(LINK);
    expect(await view.chord()).toBe(true);
    await view.settle('stored');
    expect(view.boxes()).toEqual(['']);
    // A link it cannot read stays there to mend: nothing around it is saved over it.
    await view.typeLink('knee cut');
    expect(await view.chord()).toBe(true);
    expect(view.boxes()[0]).toBe('knee cut');
    await view.done();
  });

  it('a drag along it stays in it', async () => {
    const view = await form();
    expect(view.touch('onTouchStart')).toBe(true);
    expect(view.touch('onTouchEnd')).toBe(true);
    await view.done();
  });
});

import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { TabManager, TabRegistry } from '../../web/doctor_tabs.js';

/**
 * The page switch of the sidebar is an ARIA tablist: roles, a roving tabindex, ids that tie each key to its
 * pane, and arrow/Home/End navigation that activates the target. The class, id, `data-tab-id` and `active`
 * contract that other specs click on is pinned by doctor_tabs.test.js and stays as it is.
 *
 * This file carries its own, fuller test double of the DOM (attributes, listeners, focus) so it does not
 * depend on the small one in doctor_tabs.test.js.
 */

function createElement(tagName = 'div') {
  const attrs = new Map();
  const classes = new Set();
  const listeners = new Map();
  const el = {
    tagName: String(tagName).toUpperCase(),
    id: '',
    className: '',
    title: '',
    textContent: '',
    innerHTML: '',
    dataset: {},
    style: {},
    children: [],
    focusCalls: 0,
    classList: {
      add(value) { classes.add(value); },
      remove(value) { classes.delete(value); },
      contains(value) { return classes.has(value); },
    },
    setAttribute(name, value) { attrs.set(name, String(value)); },
    getAttribute(name) {
      if (attrs.has(name)) return attrs.get(name);
      // Reflected properties count as attributes, like in a browser.
      if (name === 'role' && el.role !== undefined) return String(el.role);
      if (name === 'tabindex' && el.tabIndex !== undefined) return String(el.tabIndex);
      if (name === 'type' && el.type !== undefined) return String(el.type);
      if (name === 'aria-selected' && el.ariaSelected !== undefined) return String(el.ariaSelected);
      if (name === 'id' && el.id) return el.id;
      return null;
    },
    addEventListener(type, handler) {
      listeners.set(type, [...(listeners.get(type) || []), handler]);
    },
    removeEventListener() {},
    focus() { el.focusCalls += 1; el.ownerFocus?.(el); },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    replaceChildren(...children) {
      this.children = children;
      this.innerHTML = '';
    },
    hasClass(name) {
      return classes.has(name) || el.className.split(/\s+/).includes(name);
    },
    querySelector(selector) {
      if (selector.startsWith('#')) return this.children.find((child) => child.id === selector.slice(1)) || null;
      if (selector.startsWith('.')) return this.children.find((child) => child.hasClass(selector.slice(1))) || null;
      return null;
    },
    querySelectorAll(selector) {
      if (!selector.startsWith('.')) return [];
      return this.children.filter((child) => child.hasClass(selector.slice(1)));
    },
    fireKey(key) {
      const event = { key, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      if (typeof el.onkeydown === 'function') el.onkeydown(event);
      for (const handler of listeners.get('keydown') || []) handler(event);
      return event;
    },
  };
  return el;
}

function setup(tabIds = ['chat', 'stats', 'settings']) {
  const registry = new TabRegistry();
  const content = createElement('div');
  const tabBar = createElement('div');
  tabIds.forEach((id, index) => registry.register({
    id,
    label: id.toUpperCase(),
    icon: 'EMOJI',
    order: (index + 1) * 10,
    render: () => undefined,
  }));
  const manager = new TabManager(registry, content, tabBar);
  manager.init();
  const keys = () => tabBar.children;
  const panes = () => content.children;
  return { manager, tabBar, content, keys, panes };
}

describe('sidebar page switch semantics', () => {
  let originalDocument;
  let originalLocalStorage;
  let originalGetComputedStyle;

  beforeEach(() => {
    originalDocument = global.document;
    originalLocalStorage = global.localStorage;
    originalGetComputedStyle = global.getComputedStyle;
    global.document = { createElement: (tag) => createElement(tag) };
    const store = new Map();
    global.localStorage = {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
    };
    global.getComputedStyle = () => ({ direction: 'ltr' });
  });

  afterEach(() => {
    global.document = originalDocument;
    global.localStorage = originalLocalStorage;
    global.getComputedStyle = originalGetComputedStyle;
  });

  it('marks the bar as a tablist and each key as a tab button with the old contract intact', () => {
    const { tabBar, keys } = setup();
    expect(tabBar.getAttribute('role')).toBe('tablist');
    expect(keys()).toHaveLength(3);
    for (const key of keys()) {
      expect(key.tagName).toBe('BUTTON');
      expect(key.getAttribute('type')).toBe('button');
      expect(key.getAttribute('role')).toBe('tab');
      expect(key.className).toBe('doctor-tab-button');
      expect(key.classList.contains('doctor-seg__key')).toBe(true);
      expect(key.title).toBe(key.dataset.tabId.toUpperCase());
      expect(key.id).toBe(`doctor-tab-btn-${key.dataset.tabId}`);
      expect(key.getAttribute('aria-controls')).toBe(`doctor-tab-${key.dataset.tabId}`);
    }
  });

  it('renders the label as text and no emoji icon', () => {
    const { keys } = setup();
    for (const key of keys()) {
      expect(key.textContent).toBe(key.dataset.tabId.toUpperCase());
      expect(key.innerHTML).toBe('');
      expect(key.textContent).not.toContain('EMOJI');
    }
  });

  it('keeps exactly one key selected and focusable, and follows the active tab', () => {
    const { manager, keys } = setup();
    const state = () => keys().map((key) => [
      key.getAttribute('aria-selected'), key.getAttribute('tabindex'), key.classList.contains('active')]);
    expect(state()).toEqual([['true', '0', true], ['false', '-1', false], ['false', '-1', false]]);
    manager.activateTab('stats');
    expect(state()).toEqual([['false', '-1', false], ['true', '0', true], ['false', '-1', false]]);
    manager.activateTab('settings');
    expect(state()).toEqual([['false', '-1', false], ['false', '-1', false], ['true', '0', true]]);
  });

  it('marks each pane as a tabpanel labelled by its key', () => {
    const { manager, panes } = setup();
    manager.activateTab('stats');
    manager.activateTab('settings');
    expect(panes().map((pane) => pane.id)).toEqual(['doctor-tab-chat', 'doctor-tab-stats', 'doctor-tab-settings']);
    for (const pane of panes()) {
      expect(pane.getAttribute('role')).toBe('tabpanel');
      expect(pane.getAttribute('aria-labelledby')).toBe(`doctor-tab-btn-${pane.id.replace('doctor-tab-', '')}`);
    }
  });

  it('moves with the arrow keys, wraps at both ends, and activates and focuses the target', () => {
    const { manager, keys } = setup();
    const [chat, stats, settings] = keys();
    const focusedKeys = [];
    for (const key of keys()) key.ownerFocus = (el) => focusedKeys.push(el.dataset.tabId);

    const right = chat.fireKey('ArrowRight');
    expect(right.defaultPrevented).toBe(true);
    expect(manager.activeTabId).toBe('stats');
    expect(stats.getAttribute('aria-selected')).toBe('true');
    expect(focusedKeys.at(-1)).toBe('stats');

    stats.fireKey('ArrowRight');
    expect(manager.activeTabId).toBe('settings');
    settings.fireKey('ArrowRight');
    expect(manager.activeTabId).toBe('chat');
    chat.fireKey('ArrowLeft');
    expect(manager.activeTabId).toBe('settings');
    settings.fireKey('ArrowLeft');
    expect(manager.activeTabId).toBe('stats');
  });

  it('jumps with Home and End, and leaves other keys alone', () => {
    const { manager, keys } = setup();
    const [chat, , settings] = keys();
    settings.fireKey('End');
    expect(manager.activeTabId).toBe('settings');
    chat.fireKey('End');
    expect(manager.activeTabId).toBe('settings');
    settings.fireKey('Home');
    expect(manager.activeTabId).toBe('chat');
    const other = chat.fireKey('a');
    expect(other.defaultPrevented).toBe(false);
    const space = chat.fireKey(' ');
    expect(space.defaultPrevented).toBe(false);
    expect(manager.activeTabId).toBe('chat');
  });

  it('reverses the arrows in a right-to-left bar', () => {
    global.getComputedStyle = () => ({ direction: 'rtl' });
    const { manager, keys } = setup();
    const [chat, , settings] = keys();
    chat.fireKey('ArrowRight');
    expect(manager.activeTabId).toBe('settings');
    settings.fireKey('ArrowLeft');
    expect(manager.activeTabId).toBe('chat');
  });

  it('survives a bar with one tab', () => {
    const { manager, keys } = setup(['chat']);
    keys()[0].fireKey('ArrowRight');
    keys()[0].fireKey('Home');
    expect(manager.activeTabId).toBe('chat');
    expect(keys()[0].getAttribute('tabindex')).toBe('0');
  });
});

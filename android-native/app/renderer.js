import { Children, createElement, isValidElement } from 'react';
import createReconciler from 'react-reconciler';
import { hostConfig, ConcurrentRoot } from '@nativescript-community/react/src/host-config.js';
import { unsetValue } from '@nativescript/core';
import { createNode, updateSelect } from './native-dom';
import { renderStoryPanel, renderSvg } from './svg';

const reserved = new Set(['children', 'key', 'ref']);
const changes = new Set();

function eventName(prop) {
  const name = prop.slice(2).replace(/Capture$/, '').toLowerCase();
  return name === 'click' ? 'tap' : name;
}

function update(node, previous, next) {
  for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
    if (reserved.has(key) || next[key] === previous[key]) continue;
    const value = next[key];
    if (key === 'aria-valuenow') node.setLoadingProgress?.(value);
    if (node.localName === 'select' && key === 'onChange') {
      node.selectionChange = value;
    } else if (/^on[A-Z]/.test(key)) {
      const capture = key.endsWith('Capture');
      const name = eventName(key);
      if (previous[key]) node.removeEventListener(name, previous[key], capture);
      if (value) node.addEventListener(name, value, capture);
    } else if (key === 'style') {
      for (const property of Object.keys(previous.style ?? {})) {
        if (property in (value ?? {})) continue;
        if (property.startsWith('--')) node.style.setProperty(property, '');
        else node.style[property] = unsetValue;
      }
      for (const [property, entry] of Object.entries(value ?? {})) {
        if (property.startsWith('--')) node.style.setProperty(property, entry == null ? '' : String(entry));
        else node.style[property] = entry ?? unsetValue;
      }
    } else if (node.localName === 'canvas' && (key === 'width' || key === 'height')) {
      // Canvas bitmap dimensions count pixels. DOM attributes are strings,
      // which the native Canvas interprets as density-scaled layout lengths.
      node[key] = Number(value ?? (key === 'width' ? 300 : 150));
    } else if (node.localName === 'img' && (key === 'width' || key === 'height')) {
      node.style['css:' + key] = value ?? unsetValue;
    } else if (key === 'disabled') {
      node.disabled = Boolean(value);
      node.isEnabled = !value;
    } else if (key === 'hidden') {
      node.hidden = value;
    } else if (key === 'aria-label') {
      node.accessibilityLabel = value;
      if (node.localName === 'button' && value) {
        node.accessibilityRole = 'button';
        node.accessibilityEnabled = true;
        node.accessibilityHidden = false;
      }
      node.setAttribute(key, value);
    } else {
      const attribute = key === 'className' ? 'class' : key === 'htmlFor' ? 'for' : key;
      if (value == null) node.removeAttribute(attribute);
      else node.setAttribute(attribute, value);
    }
  }
  if (node.localName === 'select') {
    node.optionItems = Children.toArray(next.children)
      .filter((option) => isValidElement(option) && option.type === 'option')
      .map(({ props }) => {
        const label = Children.toArray(props.children).join('');
        return { label, value: String(props.value ?? label), disabled: Boolean(props.disabled) };
      });
    node.value = String(next.value ?? node.value ?? next.defaultValue ?? '');
    changes.add(node);
  }
}

function append(parent, child) {
  if (parent.localName === 'svg' || parent.svgChildren) {
    parent.svgChildren.push(child);
    child.svgParent = parent;
    changes.add(parent.svgRoot ?? parent);
  } else {
    parent.appendChild(child);
    if (parent.localName === 'select') changes.add(parent);
  }
}

function insert(parent, child, anchor) {
  if (parent.localName === 'svg' || parent.svgChildren) {
    parent.svgChildren.splice(parent.svgChildren.indexOf(anchor), 0, child);
    child.svgParent = parent;
    changes.add(parent.svgRoot ?? parent);
  } else {
    parent.insertBefore(child, anchor);
    if (parent.localName === 'select') changes.add(parent);
  }
}

function remove(parent, child) {
  if (parent.localName === 'svg' || parent.svgChildren) {
    parent.svgChildren.splice(parent.svgChildren.indexOf(child), 1);
    changes.add(parent.svgRoot ?? parent);
  } else {
    parent.removeChild(child);
    if (parent.localName === 'select') changes.add(parent);
  }
}

export const reconciler = createReconciler({
  ...hostConfig,
  getChildHostContext(context, type) { return context === 'svg' || type === 'svg' ? 'svg' : context; },
  createInstance(type, props, _root, context) {
    if (context === 'svg' && type !== 'svg') return { localName: type, svgProps: props, svgChildren: [] };
    const storyPanel = type === 'svg' && Children.toArray(props.children).some(child =>
      child?.type === 'image' && child.props.href?.startsWith('~/assets/cinematics/'));
    const node = createNode(storyPanel ? 'story-panel-image' : type, props);
    update(node, {}, props);
    if (type === 'svg') {
      node.svgProps = props;
      node.svgChildren = [];
      changes.add(node);
    }
    return node;
  },
  appendInitialChild: append,
  appendChild: append,
  appendChildToContainer: append,
  insertBefore: insert,
  insertInContainerBefore: insert,
  removeChild: remove,
  removeChildFromContainer: remove,
  commitUpdate(node, type, previous, props) {
    if (!node.svgChildren || type === 'svg') update(node, previous, props);
    if (node.svgChildren) {
      node.svgProps = props;
      let parent = node;
      while (parent.svgParent) parent = parent.svgParent;
      changes.add(parent);
    }
  },
  resetAfterCommit() {
    for (const node of changes) {
      if (node.localName === 'select') updateSelect(node);
      else if (node.localName === 'story-panel-image') renderStoryPanel(node);
      else if (node.localName === 'svg') renderSvg(node);
    }
    changes.clear();
  },
  maySuspendCommitOnUpdate: () => false,
});

export function renderApp(App, container, onError) {
  const root = reconciler.createContainer(
    container, ConcurrentRoot, null, false, null, '', onError, reportReactIssue, reportReactIssue, null,
  );
  reconciler.updateContainerSync(createElement(App), root, null, null);
  reconciler.flushSyncWork();
  return () => {
    reconciler.updateContainerSync(null, root, null, null);
    reconciler.flushSyncWork();
  };
}

function reportReactIssue(error) {
  console.warn('[android react]', error);
}

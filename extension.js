import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import GLib from 'gi://GLib';

const Direction = {
    UP: 'up',
    DOWN: 'down',
    LEFT: 'left',
    RIGHT: 'right',
};

export default class FocusControl extends Extension {

    enable() {
        this._settings = this.getSettings();

        this._showHighlight = true;
        this._focusWindow = null;
        this._highlightRect = null;
        this._timerId = null;
        this._highlightStyle = null;
        this._overviewSignalIds = [null, null];
        this._windowSignalIds = [null, null];
        this._focusSignalId = null;

        this._registerHotkey('focus-up', () => this.changeFocus(Direction.UP));
        this._registerHotkey('focus-down', () => this.changeFocus(Direction.DOWN));
        this._registerHotkey('focus-left', () => this.changeFocus(Direction.LEFT));
        this._registerHotkey('focus-right', () => this.changeFocus(Direction.RIGHT));

        this._setupSignals();
    }


    disable() {
        this._unregisterHotkey('focus-up');
        this._unregisterHotkey('focus-down');
        this._unregisterHotkey('focus-left');
        this._unregisterHotkey('focus-right');

        this._disconnectSignals();
        this._destroyTimer();
        this._destroyHighlight();

        this._settings = null;
    }


    _setupSignals() {
        this._overviewSignalIds[0] = Main.overview.connect('shown', () => {
            this._showHighlight = false;
            this._destroyTimer();
            this._highlightRect?.hide();
        });

        this._overviewSignalIds[1] = Main.overview.connect('hidden', () => {
        this._showHighlight = !Main.overview.visible;
            if (this._focusWindow) {
                this.drawHighlightAroundWindow(this._focusWindow);
            }
        });

        this._focusSignalId = global.display.connect('notify::focus-window', () => {
            this._disconnectWindowSignals();

            this._focusWindow = global.display.get_focus_window();
            if (!this._focusWindow) {
                this._highlightRect?.hide();
                return;
            }

            this._windowSignalIds[0] = this._focusWindow.connect('size-changed', () => {
                if (this._highlightRect?.visible)
                    this.drawHighlightAroundWindow(this._focusWindow);
            });
            this._windowSignalIds[1] = this._focusWindow.connect('position-changed', () => {
                if (this._highlightRect?.visible)
                    this.drawHighlightAroundWindow(this._focusWindow);
            });

            this.drawHighlightAroundWindow(this._focusWindow);
        });
    }

    _disconnectWindowSignals() {
        if (!this._focusWindow)
            return;

        for (let i = 0; i < this._windowSignalIds.length; i++) {
            if (this._windowSignalIds[i]) {
                this._focusWindow.disconnect(this._windowSignalIds[i]);
                this._windowSignalIds[i] = null;
            }
        }
    }

    _disconnectSignals() {
        for (let i = 0; i < this._overviewSignalIds.length; i++) {
            if (this._overviewSignalIds[i]) {
                Main.overview.disconnect(this._overviewSignalIds[i]);
                this._overviewSignalIds[i] = null;
            }
        }

        if (this._focusSignalId) {
            global.display.disconnect(this._focusSignalId);
            this._focusSignalId = null;
        }

        this._disconnectWindowSignals();
        this._focusWindow = null;
    }

    _registerHotkey(name, callback) {
        Main.wm.addKeybinding(
            name,                         // GSettings key
            this._settings,               // Where the keybinding is stored
            Meta.KeyBindingFlags.NONE,
            Shell.ActionMode.NORMAL,      // Hotkeys work in normal mode
            callback                      // THIS FUNCTION RUNS ON KEY PRESS
        );
    }

    _unregisterHotkey(name) {
        Main.wm.removeKeybinding(name);
    }

    changeFocus(dir) {
        const currentWindow = global.display.get_focus_window();
        if (!currentWindow)
            return;

        const workspace = global.workspace_manager.get_active_workspace();
        const windows = workspace.list_windows().filter(win => !(
            win === currentWindow ||
            win.minimized ||
            win.get_frame_type() !== Meta.FrameType.NORMAL
        ));

        const cw = currentWindow.get_frame_rect();

        let best = null;
        let bestDistance = Infinity;

        const threshold = 10; // pixels

        for (const win of windows) {
            const fw = win.get_frame_rect();

            // Direction filter
            switch (dir) {
                case Direction.RIGHT:
                    if (fw.x + fw.width < cw.x + cw.width) continue;
                    break;
                case Direction.LEFT:
                    if (fw.x > cw.x) continue;
                    break;
                case Direction.UP:
                    if (fw.y > cw.y) continue;
                    break;
                case Direction.DOWN:
                    if (fw.y + fw.height < cw.y + cw.height) continue;
                    break;
            }

            let dx = Math.max(cw.x - (fw.x + fw.width), fw.x - (cw.x + cw.width), 0);
            let dy = Math.max(cw.y - (fw.y + fw.height), fw.y - (cw.y + cw.height), 0);

            const overlapX = dx === 0;
            const overlapY = dy === 0;

            // skip windows that overlap only in movemnt axis (e.g. direcly above when moving to the side)
            if (dir == Direction.LEFT || dir == Direction.RIGHT) {
                if (!overlapY && overlapX) continue;
            }
            if (dir == Direction.UP || dir == Direction.DOWN) {
                if (!overlapX && overlapY) continue;
            }

            // clamp values for partial overlaps
            const partialOverlap = overlapX !== overlapY;
            if (partialOverlap) {
                if (overlapX) dx = 0;
                if (overlapY) dy = 0;
            }

            const dist = dx + dy;


            if (bestDistance - dist > threshold) {
                bestDistance = dist;
                best = win;
            } else if (dist - bestDistance < threshold) {
                // Tie-breaker: prefer more recent windows
                if (win.get_user_time() > best.get_user_time()) {
                    bestDistance = dist;
                    best = win;
                }
            }
        }

        best?.activate(global.get_current_time());
        this.drawHighlightAroundWindow(best || currentWindow);
    }


    _destroyHighlight() {
        if (this._highlightRect) {
            this._highlightRect.destroy();
            this._highlightRect = null;
            this._highlightStyle = null;
        }
    }

    _destroyTimer() {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = null;
        }
    }

    drawHighlightAroundWindow(window) {
        if (!this._showHighlight || !window) {
            return;
        }

        if (!this._highlightRect) {
            this._highlightRect = new St.Widget({ reactive: false });
            Main.uiGroup.add_child(this._highlightRect);
        }
        Main.uiGroup.set_child_above_sibling(this._highlightRect, null);

        const cw = window.get_frame_rect();

        const border_color = this._settings.get_string('border-color');
        const corner_radius = this._settings.get_int('corner-radius');
        const border_width = this._settings.get_int('border-width');

        const style = 'border: ' + border_width + 'px solid ' + border_color + '; ' +
            'border-radius: ' + corner_radius + 'px; ';

        if (style !== this._highlightStyle) {
            this._highlightRect.set_style(style);
            this._highlightStyle = style;
        }

        this._highlightRect.set_position(cw.x, cw.y);
        this._highlightRect.set_size(cw.width, cw.height);
        this._highlightRect.show();

        const duration = this._settings.get_int('highlight-duration');

        this._destroyTimer();

        if (duration > 0) {
            this._timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, duration, () => {
                this._highlightRect?.hide();
                this._timerId = null;
                return GLib.SOURCE_REMOVE;
            });
        }
    }
}

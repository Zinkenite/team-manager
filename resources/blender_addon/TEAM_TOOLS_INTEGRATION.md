# Extending Your Existing Blender Team Tools Add-on

`runetrack_bridge.py` is designed to work **either** as a standalone Blender add-on **or** as a lightweight drop-in module inside your existing Blender Team Tools add-on.

## Option 1: Drop into your Team Tools Add-on Package (Recommended)

1. In Runetrack → **Live Tracker**, click **Export Bridge Module to Team Tools Add-on Folder** (or copy `runetrack_bridge.py` next to your add-on's `__init__.py`).
2. In your Team Tools `__init__.py`, import and hook `register()` / `unregister()`:

```python
from . import runetrack_bridge


def register():
    # ... your existing Team Tools registration ...
    runetrack_bridge.register()


def unregister():
    runetrack_bridge.unregister()
    # ... your existing Team Tools unregistration ...
```

3. Reload Blender. Your Team Tools add-on will now automatically report the active `.blend` file path and process PID to Runetrack over authenticated localhost IPC (`127.0.0.1`) on file open, file save, and every 5 seconds.

## Option 2: Standalone Add-on

In Runetrack → **Live Tracker**, click **Install** next to your detected Blender version, then enable **System: Runetrack Activity Bridge** in **Edit → Preferences → Add-ons**.

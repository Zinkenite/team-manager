"""
Runetrack Blender Bridge Add-on
Lightweight, privacy-first reporter that sends only the active .blend file path
and Blender process PID to the local Runetrack desktop app over localhost IPC.
No screenshots, no keystrokes, no telemetry leave your machine from this add-on.
"""

bl_info = {
    "name": "Runetrack Activity Bridge",
    "author": "Runetrack",
    "version": (0, 1, 0),
    "blender": (3, 6, 0),
    "location": "Background Service",
    "description": "Reports the currently open .blend file to the local Runetrack desktop app via authenticated localhost IPC.",
    "category": "System",
}

import json
import os
import socket
import threading
import bpy
from bpy.app.handlers import persistent

_TIMER_INTERVAL_SECONDS = 5.0
_is_registered = False


def _get_ipc_config_path() -> str:
    local_app_data = os.environ.get("LOCALAPPDATA")
    if local_app_data:
        return os.path.join(local_app_data, "Runetrack", "ipc.json")
    return os.path.join(os.path.expanduser("~"), ".runetrack", "ipc.json")


def _send_payload_async(payload: dict) -> None:
    def _worker() -> None:
        config_path = _get_ipc_config_path()
        if not os.path.exists(config_path):
            return
        try:
            with open(config_path, "r", encoding="utf-8") as f:
                cfg = json.load(f)
            port = int(cfg.get("port", 0))
            token = str(cfg.get("token", ""))
            if not port or not token:
                return

            message = dict(payload)
            message["token"] = token
            raw = (json.dumps(message) + "\n").encode("utf-8")

            with socket.create_connection(("127.0.0.1", port), timeout=1.0) as sock:
                sock.sendall(raw)
        except Exception:
            # Never disturb the Blender user if Runetrack is closed or restarting.
            pass

    thread = threading.Thread(target=_worker, daemon=True)
    thread.start()


def _report_current_file(event: str) -> None:
    try:
        filepath = bpy.data.filepath or ""
        version_str = ".".join(str(x) for x in bpy.app.version)
        payload = {
            "pid": os.getpid(),
            "blend_path": filepath,
            "is_saved": bool(filepath),
            "blender_version": version_str,
            "event": event,
        }
        _send_payload_async(payload)
    except Exception:
        pass


@persistent
def _on_load_post(_dummy):
    _report_current_file("load_post")


@persistent
def _on_save_post(_dummy):
    _report_current_file("save_post")


def _heartbeat_timer():
    if not _is_registered:
        return None
    _report_current_file("heartbeat")
    return _TIMER_INTERVAL_SECONDS


def register():
    global _is_registered
    _is_registered = True
    if _on_load_post not in bpy.app.handlers.load_post:
        bpy.app.handlers.load_post.append(_on_load_post)
    if _on_save_post not in bpy.app.handlers.save_post:
        bpy.app.handlers.save_post.append(_on_save_post)
    if not bpy.app.timers.is_registered(_heartbeat_timer):
        bpy.app.timers.register(_heartbeat_timer, first_interval=1.0, persistent=True)
    _report_current_file("register")


def unregister():
    global _is_registered
    _is_registered = False
    if _on_load_post in bpy.app.handlers.load_post:
        bpy.app.handlers.load_post.remove(_on_load_post)
    if _on_save_post in bpy.app.handlers.save_post:
        bpy.app.handlers.save_post.remove(_on_save_post)
    if bpy.app.timers.is_registered(_heartbeat_timer):
        bpy.app.timers.unregister(_heartbeat_timer)


if __name__ == "__main__":
    register()

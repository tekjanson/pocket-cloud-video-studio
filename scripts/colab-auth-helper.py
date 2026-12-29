#!/usr/bin/env python3
"""Non-blocking OAuth2 helper for Google Colab CLI integration in Pocket Cloud Video Studio."""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.parse
from importlib import resources
from pathlib import Path


DEFAULT_STATE_DIR = os.path.expanduser("~/.cluster/data/video-studio")


def _load_client_config(config_path: str | None = None) -> dict:
    path = config_path or os.path.expanduser("~/.colab-cli-oauth-config.json")
    if os.path.exists(path):
        with open(path, "r", encoding="utf-8") as fh:
            return json.load(fh)
    cfg_res = resources.files("colab_cli").joinpath("oauth_config.json")
    if cfg_res.is_file():
        return json.loads(cfg_res.read_text(encoding="utf-8"))
    raise FileNotFoundError("Google Colab OAuth client config not found.")


def _extract_code(raw: str) -> str:
    txt = str(raw or "").strip()
    if not txt:
        raise ValueError("Authorization code is empty.")
    if txt.startswith("http://") or txt.startswith("https://") or "code=" in txt:
        parsed = urllib.parse.urlparse(txt if "://" in txt else f"https://example.invalid/?{txt}")
        qs = urllib.parse.parse_qs(parsed.query)
        if "code" in qs and qs["code"]:
            return qs["code"][0].strip()
    return txt


def _read_status() -> dict:
    import keyring
    from google.auth.transport.requests import Request
    from google.oauth2.credentials import Credentials
    from colab_cli.auth import (
        LEGACY_TOKEN_PATH,
        _get_token_from_keyring,
        _remove_legacy_token,
        _save_token_to_keyring,
    )

    kr = keyring.get_keyring()
    kr_name = f"{kr.__class__.__module__}.{kr.__class__.__name__}"

    creds = None
    token_source = None
    error = None

    try:
        tok_json = _get_token_from_keyring()
        if tok_json:
            creds = Credentials.from_authorized_user_info(json.loads(tok_json))
            token_source = "keyring"
    except Exception as exc:
        error = f"Keyring read error: {exc}"

    if creds is None and os.path.exists(LEGACY_TOKEN_PATH):
        try:
            creds = Credentials.from_authorized_user_file(LEGACY_TOKEN_PATH)
            token_source = "legacy-file"
        except Exception as exc:
            error = error or f"Legacy token read error: {exc}"

    authenticated = False
    expired = False
    if creds is not None:
        if creds.valid:
            authenticated = True
        elif creds.expired and creds.refresh_token:
            try:
                creds.refresh(Request())
                authenticated = bool(creds.valid)
                if authenticated:
                    try:
                        _save_token_to_keyring(creds.to_json())
                        _remove_legacy_token()
                        token_source = "keyring"
                    except Exception:
                        pass
            except Exception as exc:
                expired = True
                error = error or f"Token refresh failed: {exc}"
        else:
            expired = bool(creds.expired)

    return {
        "ok": True,
        "installed": True,
        "authenticated": authenticated,
        "expired": expired,
        "keyringBackend": kr_name,
        "tokenSource": token_source,
        "scopes": list(creds.scopes or []) if creds and creds.scopes else [],
        "error": error,
    }


def _cmd_status(_args: argparse.Namespace) -> int:
    print(json.dumps(_read_status()))
    return 0


def _cmd_start_auth(args: argparse.Namespace) -> int:
    from google_auth_oauthlib.flow import InstalledAppFlow
    from colab_cli.auth import PUBLIC_SCOPES, REMOTE_REDIRECT_URI

    state_file = Path(args.state_file)
    state_file.parent.mkdir(parents=True, exist_ok=True)
    client_config = _load_client_config(args.client_config)

    flow = InstalledAppFlow.from_client_config(client_config, PUBLIC_SCOPES)
    flow.redirect_uri = REMOTE_REDIRECT_URI
    auth_url, state = flow.authorization_url(prompt="consent", token_usage="remote")

    payload = {
        "state": state,
        "redirect_uri": REMOTE_REDIRECT_URI,
        "code_verifier": getattr(flow, "code_verifier", None),
        "scopes": list(PUBLIC_SCOPES),
    }
    tmp = state_file.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    os.chmod(tmp, 0o600)
    os.replace(tmp, state_file)
    os.chmod(state_file, 0o600)

    print(
        json.dumps(
            {
                "ok": True,
                "authUrl": auth_url,
                "redirectUri": REMOTE_REDIRECT_URI,
            }
        )
    )
    return 0


def _cmd_finish_auth(args: argparse.Namespace) -> int:
    from google_auth_oauthlib.flow import InstalledAppFlow
    from colab_cli.auth import (
        LEGACY_TOKEN_PATH,
        PUBLIC_SCOPES,
        REMOTE_REDIRECT_URI,
        _remove_legacy_token,
        _save_token_to_keyring,
    )

    state_file = Path(args.state_file)
    if not state_file.exists():
        raise FileNotFoundError("No pending Colab OAuth session found. Click Connect Google Colab first.")

    state_data = json.loads(state_file.read_text(encoding="utf-8"))
    code = _extract_code(args.code)
    client_config = _load_client_config(args.client_config)

    flow = InstalledAppFlow.from_client_config(client_config, state_data.get("scopes") or PUBLIC_SCOPES)
    flow.redirect_uri = state_data.get("redirect_uri") or REMOTE_REDIRECT_URI
    if state_data.get("code_verifier"):
        flow.code_verifier = state_data["code_verifier"]

    flow.oauth2session.scope = None
    token = flow.fetch_token(code=code)
    flow.oauth2session.scope = token.get("scope")
    creds_json = flow.credentials.to_json()

    storage = "keyring"
    try:
        _save_token_to_keyring(creds_json)
        _remove_legacy_token()
    except Exception:
        legacy = Path(LEGACY_TOKEN_PATH)
        legacy.parent.mkdir(parents=True, exist_ok=True)
        legacy.write_text(creds_json, encoding="utf-8")
        os.chmod(legacy, 0o600)
        storage = "legacy-file"

    try:
        state_file.unlink()
    except OSError:
        pass

    print(json.dumps({"ok": True, "authenticated": True, "storage": storage}))
    return 0


def _cmd_logout(args: argparse.Namespace) -> int:
    from colab_cli.auth import clear_oauth_token

    removed = clear_oauth_token()
    state_file = Path(args.state_file)
    if state_file.exists():
        try:
            state_file.unlink()
        except OSError:
            pass
    print(json.dumps({"ok": True, "removed": bool(removed)}))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Pocket Cloud Colab OAuth helper")
    parser.add_argument(
        "--state-file",
        default=os.path.join(DEFAULT_STATE_DIR, ".colab-auth-state.json"),
        help="Path to pending PKCE OAuth state file",
    )
    parser.add_argument("--client-config", default="", help="Optional OAuth client config JSON path")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("status")
    sub.add_parser("start-auth")
    p_fin = sub.add_parser("finish-auth")
    p_fin.add_argument("--code", required=True, help="Authorization code or redirected callback URL")
    sub.add_parser("logout")

    args = parser.parse_args()
    try:
        if args.command == "status":
            return _cmd_status(args)
        if args.command == "start-auth":
            return _cmd_start_auth(args)
        if args.command == "finish-auth":
            return _cmd_finish_auth(args)
        if args.command == "logout":
            return _cmd_logout(args)
        raise ValueError(f"Unknown command: {args.command}")
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}))
        return 1


if __name__ == "__main__":
    sys.exit(main())

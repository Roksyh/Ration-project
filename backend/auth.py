"""Google Identity Services and revocable, single-process sessions."""
import os
from collections import OrderedDict
from pathlib import Path
from secrets import token_urlsafe
from threading import Lock
from time import monotonic

from fastapi import APIRouter, HTTPException, Request, Response
from google.auth.exceptions import GoogleAuthError
from google.auth.transport.requests import Request as GoogleRequest
from google.oauth2.id_token import verify_oauth2_token
from pydantic import BaseModel, Field
from requests.exceptions import RequestException

router = APIRouter(prefix="/api/auth")
sessions = OrderedDict()
lock = Lock()
TTL = 86400
COOKIE = "ration_session"


def client_id():
    path = Path(__file__).resolve().parents[1] / "google-client-id.txt"
    return os.getenv("GOOGLE_CLIENT_ID") or (path.read_text(encoding="utf-8-sig").strip() if path.exists() else "")


def current(request: Request):
    key = request.cookies.get(COOKIE)
    with lock:
        entry = sessions.get(key)
        if entry and entry[0] > monotonic():
            return entry[1]
        sessions.pop(key, None)


def require_user(request: Request):
    user = current(request)
    if not user:
        raise HTTPException(401, "Войдите в аккаунт")
    if request.method not in ("GET", "HEAD"):
        check_origin(request)
    return user["sub"]


def check_origin(request):
    if request.headers.get("origin") != str(request.base_url).rstrip("/"):
        raise HTTPException(403, "Недопустимый источник запроса")


@router.get("/session")
def session(request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    user = current(request)
    if user:
        return {"name": user["name"]}
    audience = client_id()
    nonce = request.cookies.get("ration_nonce") or token_urlsafe(32)
    response.set_cookie("ration_nonce", nonce, max_age=600, httponly=True,
                        secure=request.url.scheme == "https", samesite="strict")
    return {"clientId": audience, "nonce": nonce}


class Login(BaseModel):
    credential: str = Field(max_length=8192)


@router.post("/google")
def login(body: Login, request: Request, response: Response):
    check_origin(request)
    audience = client_id()
    nonce = request.cookies.get("ration_nonce")
    if not audience:
        raise HTTPException(503, "Вход через Google ещё не настроен")
    if not nonce:
        raise HTTPException(401, "Обновите страницу входа")
    try:
        claims = verify_oauth2_token(body.credential, GoogleRequest(), audience)
    except (ValueError, GoogleAuthError, RequestException) as exc:
        raise HTTPException(401, "Не удалось подтвердить вход") from exc
    if claims.get("nonce") != nonce or not claims.get("sub"):
        raise HTTPException(401, "Неверные данные входа")
    key = token_urlsafe(32)
    user = {"sub": claims["sub"], "name": claims.get("name") or "Мой аккаунт"}
    with lock:
        sessions.pop(request.cookies.get(COOKIE), None)
        sessions[key] = (monotonic() + TTL, user)
        if len(sessions) > 4096:
            sessions.popitem(last=False)
    response.delete_cookie("ration_nonce")
    response.set_cookie(COOKIE, key, max_age=TTL, httponly=True,
                        secure=request.url.scheme == "https", samesite="lax")
    return {"name": user["name"]}


@router.post("/logout")
def logout(request: Request, response: Response):
    check_origin(request)
    with lock:
        sessions.pop(request.cookies.get(COOKIE), None)
    response.delete_cookie(COOKIE)
    return {"ok": True}

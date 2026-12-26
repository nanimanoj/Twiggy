"""Mandatory evaluation token provisioning endpoint."""

import uuid

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.core.constants import rupees_to_paise
from app.core.security import create_access_token, hash_token
from app.db.models import AuthToken, Cart, User, UserProfile
from app.db.session import get_db
from app.schemas.auth import EvalTokenRequest, EvalTokenResponse

router = APIRouter(prefix="/api/eval", tags=["eval"])


@router.post("/token", response_model=EvalTokenResponse, status_code=status.HTTP_200_OK)
def create_eval_token(
    payload: EvalTokenRequest,
    db: Session = Depends(get_db),
) -> EvalTokenResponse:
    """Create a fresh, isolated evaluation user with requested constraints and return bearer JWT."""
    unique_suffix = uuid.uuid4().hex
    budget_paise = None if payload.budget is None else rupees_to_paise(payload.budget)

    user = User(
        email=f"eval-{unique_suffix}@twiggy-eval.local",
        password_hash=None,
        full_name=f"Eval User {unique_suffix[:8]}",
        is_eval_user=True,
        is_active=True,
    )
    user.profile = UserProfile(
        diet=payload.diet,
        allergens=payload.allergens,
        city=payload.city,
        budget_paise=budget_paise,
    )
    user.cart = Cart(version=1)
    db.add(user)
    db.flush()

    token, jti, expires_at = create_access_token(user.id, is_eval=True)
    db.add(
        AuthToken(
            user_id=user.id,
            jti=jti,
            token_hash=hash_token(token),
            expires_at=expires_at,
        )
    )
    db.commit()

    return EvalTokenResponse(token=token)

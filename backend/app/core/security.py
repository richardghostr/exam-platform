"""Primitives de sécurité : mots de passe, jetons, comparaison à temps constant."""

import hashlib
import hmac
import secrets

import bcrypt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

_hasher = PasswordHasher()  # Argon2id, paramètres recommandés par la bibliothèque

# Empreinte factice : permet un temps de réponse constant quand l'utilisateur n'existe pas
# (évite l'énumération de comptes par mesure du temps).
_DUMMY_HASH = _hasher.hash(secrets.token_urlsafe(16))

COMMON_PASSWORDS = frozenset({
    "password", "password1", "123456789", "1234567890", "azertyuiop", "qwertyuiop",
    "motdepasse", "motdepasse1", "examsafe", "examsafe123", "administrateur", "iloveyou12",
})


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, stored_hash: str | None) -> tuple[bool, bool]:
    """Vérifie un mot de passe.

    Retourne (valide, doit_être_re_haché). Accepte les empreintes bcrypt (`$2y$`) héritées de
    l'ancienne application PHP pour que les utilisateurs migrés gardent leur mot de passe ;
    elles sont converties en Argon2id à la première connexion réussie.
    """
    if not stored_hash:
        _safe_verify(_DUMMY_HASH, password)
        return False, False
    if stored_hash.startswith(("$2y$", "$2a$", "$2b$")):
        normalized = "$2b$" + stored_hash[4:]
        try:
            ok = bcrypt.checkpw(password.encode(), normalized.encode())
        except ValueError:
            return False, False
        return ok, ok
    if not _safe_verify(stored_hash, password):
        return False, False
    return True, _hasher.check_needs_rehash(stored_hash)


def _safe_verify(stored_hash: str, password: str) -> bool:
    try:
        return _hasher.verify(stored_hash, password)
    except (VerificationError, InvalidHashError):
        return False


def password_problems(password: str, *, min_length: int, email: str | None = None) -> list[str]:
    problems: list[str] = []
    if len(password) < min_length:
        problems.append(f"Au moins {min_length} caractères.")
    if len(password) > 256:
        problems.append("256 caractères maximum.")
    if password.lower() in COMMON_PASSWORDS:
        problems.append("Mot de passe trop courant.")
    local_part = email.split("@")[0].lower() if email else ""
    # En dessous de 4 caractères, l'identifiant se retrouve par hasard dans trop de mots de passe.
    if len(local_part) >= 4 and local_part in password.lower():
        problems.append("Ne doit pas contenir votre identifiant.")
    return problems


def new_token() -> str:
    """Jeton opaque de 256 bits, transmis au client."""
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    """Seule l'empreinte est stockée : une fuite de la base ne donne pas de session valide."""
    return hashlib.sha256(token.encode()).hexdigest()


def tokens_equal(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode(), b.encode())

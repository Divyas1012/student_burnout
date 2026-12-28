"""
core/passwords.py
Pure password hashing and verification utilities (PBKDF2-HMAC-SHA256)
with legacy hash & plaintext migration support.
"""

import hashlib
import hmac
import os
from typing import Optional

PBKDF2_ITERATIONS = 200_000
LEGACY_PBKDF2_ITERATIONS = 100_000
HASH_PREFIX = "pbkdf2_sha256"


def hash_password(password: str) -> str:
    """Hashes a plaintext password using PBKDF2-HMAC-SHA256 with a 16-byte random salt."""
    salt = os.urandom(16).hex()
    key = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        bytes.fromhex(salt),
        PBKDF2_ITERATIONS,
    )
    return f"{HASH_PREFIX}${PBKDF2_ITERATIONS}${salt}${key.hex()}"


def verify_password(plain_password: str, stored_hash: Optional[str]) -> bool:
    """
    Verifies a password against:
    1. Versioned PBKDF2 hashes: pbkdf2_sha256$<iters>$<salt>$<digest>
    2. Legacy PBKDF2 hashes: <salt>$<digest> (100,000 iterations)
    3. Legacy plaintext records (no '$') using constant-time comparison
    """
    if not stored_hash or not plain_password:
        return False

    try:
        parts = stored_hash.split("$")
        if len(parts) == 4 and parts[0] == HASH_PREFIX:
            iterations = int(parts[1])
            salt_hex, key_hex = parts[2], parts[3]
            test_key = hashlib.pbkdf2_hmac(
                "sha256",
                plain_password.encode("utf-8"),
                bytes.fromhex(salt_hex),
                iterations,
            )
            return hmac.compare_digest(test_key.hex(), key_hex)

        if len(parts) == 2:
            salt_hex, key_hex = parts
            test_key = hashlib.pbkdf2_hmac(
                "sha256",
                plain_password.encode("utf-8"),
                bytes.fromhex(salt_hex),
                LEGACY_PBKDF2_ITERATIONS,
            )
            return hmac.compare_digest(test_key.hex(), key_hex)

        return hmac.compare_digest(plain_password, stored_hash)
    except Exception:
        return False


def needs_rehash(stored_hash: Optional[str]) -> bool:
    """Returns True if the stored hash uses a legacy format that should be upgraded on login."""
    if not stored_hash:
        return True
    return not stored_hash.startswith(f"{HASH_PREFIX}${PBKDF2_ITERATIONS}$")

from app.core.security import hash_password, hash_token, password_problems, verify_password


def test_password_rules():
    assert password_problems("short", min_length=10) != []
    assert password_problems("motdepasse1", min_length=10) == ["Mot de passe trop courant."]
    assert password_problems("jean.dupont-2026!", min_length=10, email="jean.dupont@x.fr") == [
        "Ne doit pas contenir votre identifiant."]
    # Un identifiant très court ne doit pas rendre la plupart des mots de passe invalides.
    assert password_problems("New-Strong-Pass-9", min_length=10, email="r@a.fr") == []


def test_argon2_roundtrip_and_no_rehash_needed():
    h = hash_password("Correct-Horse-42")
    assert h.startswith("$argon2id$")
    assert verify_password("Correct-Horse-42", h) == (True, False)
    assert verify_password("wrong", h) == (False, False)


def test_missing_hash_is_rejected():
    assert verify_password("anything", None) == (False, False)


def test_tokens_are_stored_hashed():
    assert hash_token("abc") != "abc" and len(hash_token("abc")) == 64

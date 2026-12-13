from app.core import mail
from tests.conftest import create_org, create_user, login


async def test_anonymous_gets_401(client):
    assert (await client.get("/api/v1/org/members")).status_code == 401


async def test_role_matrix_for_member_management(make_client):
    org = await create_org()
    await create_user("admin@a.fr", org=org, role="org_admin")
    await create_user("prof@a.fr", org=org, role="teacher")
    await create_user("eleve@a.fr", org=org, role="student")

    expected = {"admin@a.fr": 200, "prof@a.fr": 403, "eleve@a.fr": 403}
    for email, code in expected.items():
        c = make_client()
        await login(c, email)
        assert (await c.get("/api/v1/org/members")).status_code == code, email

    stats = {"admin@a.fr": 200, "prof@a.fr": 200, "eleve@a.fr": 403}
    for email, code in stats.items():
        c = make_client()
        await login(c, email)
        assert (await c.get("/api/v1/org/stats")).status_code == code, email


async def test_stats_are_computed_from_real_data(client):
    org = await create_org()
    await create_user("admin@a.fr", org=org, role="org_admin")
    for i in range(3):
        await create_user(f"e{i}@a.fr", org=org, role="student")
    await create_user("prof@a.fr", org=org, role="teacher")
    await login(client, "admin@a.fr")
    body = (await client.get("/api/v1/org/stats")).json()
    assert body["members"] == {"org_admin": 1, "teacher": 1, "student": 3}
    assert body["new_members_30d"] == 5
    assert body["active_members_30d"] == 1  # seul l'admin s'est connecté
    # Activité : 30 jours consécutifs, jours vides compris ; rien d'inventé.
    assert len(body["activity"]) == 30 and body["activity"][-1]["day"] > body["activity"][0]["day"]
    assert all(d["started"] == d["submitted"] == 0 for d in body["activity"])
    assert body["open_incidents"] == 0


async def test_tenant_isolation_between_organizations(make_client):
    org_a = await create_org("A")
    org_b = await create_org("B")
    await create_user("admin-a@a.fr", org=org_a, role="org_admin")
    await create_user("admin-b@b.fr", org=org_b, role="org_admin")
    await create_user("eleve-b@b.fr", org=org_b, role="student")

    b = make_client()
    await login(b, "admin-b@b.fr")
    victim = (await b.get("/api/v1/org/members", params={"role": "student"})).json()["items"][0]

    a = make_client()
    await login(a, "admin-a@a.fr")
    listing = (await a.get("/api/v1/org/members")).json()
    assert [m["email"] for m in listing["items"]] == ["admin-a@a.fr"]
    # Connaître l'identifiant d'un membre d'un autre établissement ne donne aucun accès.
    r = await a.patch(f"/api/v1/org/members/{victim['membership_id']}", json={"status": "disabled"})
    assert r.status_code == 404
    # Impossible de basculer vers un établissement dont on n'est pas membre.
    r = await a.post("/api/v1/auth/switch-organization", json={"organization_id": str(org_b.id)})
    assert r.status_code == 403


async def test_platform_admin_creates_org_and_admin_accepts_invitation(client, make_client):
    await create_user("root@examsafe.fr", platform_admin=True)
    await login(client, "root@examsafe.fr")
    r = await client.post("/api/v1/platform/organizations", json={
        "name": "Université Test", "slug": "univ-test", "admin_email": "dir@univ.fr",
        "admin_first_name": "Dina", "admin_last_name": "Directrice"})
    assert r.status_code == 201, r.text
    assert r.json()["member_counts"]["org_admin"] == 1
    dup = await client.post("/api/v1/platform/organizations", json={
        "name": "Autre", "slug": "univ-test", "admin_email": "x@univ.fr",
        "admin_first_name": "X", "admin_last_name": "Y"})
    assert dup.status_code == 409

    token = mail.outbox[-1].get_content().split("token=")[1].split()[0]
    new = make_client()
    r = await new.post("/api/v1/auth/invitation/accept", json={"token": token, "password": "Dina-Strong-77"})
    assert r.status_code == 204
    me = await login(new, "dir@univ.fr", "Dina-Strong-77")
    assert me["active_organization"]["slug"] == "univ-test"
    assert me["active_organization"]["role"] == "org_admin"


async def test_non_platform_admin_cannot_create_org(client):
    org = await create_org()
    await create_user("admin@a.fr", org=org, role="org_admin")
    await login(client, "admin@a.fr")
    r = await client.post("/api/v1/platform/organizations", json={
        "name": "Pirate", "slug": "pirate", "admin_email": "p@p.fr",
        "admin_first_name": "P", "admin_last_name": "P"})
    assert r.status_code == 403


async def test_org_admin_adds_member_and_cannot_remove_last_admin(client, make_client):
    org = await create_org()
    await create_user("admin@a.fr", org=org, role="org_admin")
    me = await login(client, "admin@a.fr")

    r = await client.post("/api/v1/org/members", json={
        "email": "nouveau@a.fr", "first_name": "Noé", "last_name": "Nouveau", "role": "teacher"})
    assert r.status_code == 201 and r.json()["invitation_pending"] is True
    dup = await client.post("/api/v1/org/members", json={
        "email": "NOUVEAU@a.fr", "first_name": "N", "last_name": "N", "role": "student"})
    assert dup.status_code == 409

    own = next(m for m in (await client.get("/api/v1/org/members")).json()["items"]
               if m["user_id"] == me["user"]["id"])
    r = await client.patch(f"/api/v1/org/members/{own['membership_id']}", json={"role": "teacher"})
    assert r.status_code == 400 and r.json()["title"] == "last_admin"


async def test_disabling_member_revokes_their_sessions(client, make_client):
    org = await create_org()
    await create_user("admin@a.fr", org=org, role="org_admin")
    await create_user("eleve@a.fr", org=org, role="student")
    student = make_client()
    await login(student, "eleve@a.fr")
    await login(client, "admin@a.fr")
    target = (await client.get("/api/v1/org/members", params={"q": "eleve"})).json()["items"][0]
    r = await client.patch(f"/api/v1/org/members/{target['membership_id']}", json={"status": "disabled"})
    assert r.status_code == 200 and r.json()["status"] == "disabled"
    assert (await student.get("/api/v1/auth/me")).status_code == 401


async def test_role_cannot_be_injected_by_unknown_values(client):
    org = await create_org()
    await create_user("admin@a.fr", org=org, role="org_admin")
    await login(client, "admin@a.fr")
    r = await client.post("/api/v1/org/members", json={
        "email": "x@a.fr", "first_name": "X", "last_name": "X", "role": "platform_admin"})
    assert r.status_code == 422


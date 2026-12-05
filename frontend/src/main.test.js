import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderRosterUI, isValidMatchResult, resolveHalUrl, transferCaptain } from './main.js';

describe('HATEOAS UI Contract Tests (ua.cdu.edu.fotius.fspm.valorant)', () => {
    beforeEach(() => {
        localStorage.clear();
        localStorage.setItem('jwt_token', 'jwt-token-for-ProGamer#EUW');
        localStorage.setItem('user_id', 'p-001');
        document.body.innerHTML = `
            <div id="env-mode-badge"></div>
            <div id="auth-box"></div>
            <div id="user-select"></div>
            <div id="roster-header"></div>
            <div id="agents-grid"></div>
            <div id="hateoas-actions"></div>
            <div id="match-result-card"></div>
        `;
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('GIVEN Roster response WITH _links.lock_in THEN renders Lock In button in DOM', () => {
        const mockRoster = {
            id: "r-101", mapName: "Ascent", status: "DRAFT", members: [],
            _links: { lock_in: { href: "/api/v1/rosters/r-101/lock", method: "POST" } }
        };
        renderRosterUI(mockRoster);
        const lockBtn = document.getElementById('lock-btn');
        expect(lockBtn).not.toBeNull();
        expect(lockBtn.textContent).toBe('LOCK IN ROSTER');
    });

    it("GIVEN null roster with reason 'unauthenticated' THEN shows Not Logged In prompt and pulses auth-box", () => {
        renderRosterUI(null, 'unauthenticated');
        const header = document.getElementById('roster-header');
        expect(header.textContent).toMatch(/Not Logged In/i);
        const gotoBtn = document.getElementById('goto-login-btn');
        expect(gotoBtn).not.toBeNull();
        expect(document.getElementById('auth-box').className).toMatch(/animate-pulse/);
    });

    it("GIVEN null roster with reason 'error' THEN clears any pulse and shows no login prompt", () => {
        renderRosterUI(null, 'error');
        const header = document.getElementById('roster-header');
        expect(header.innerHTML).toBe('');
        expect(document.getElementById('auth-box').className).not.toMatch(/animate-pulse/);
    });

    it('GIVEN authenticated roster THEN clears auth-box pulse left over from a prior prompt', () => {
        renderRosterUI(null, 'unauthenticated');
        expect(document.getElementById('auth-box').className).toMatch(/animate-pulse/);
        const mockRoster = {
            id: "r-101", mapName: "Ascent", status: "DRAFT", members: [],
            _links: {}
        };
        renderRosterUI(mockRoster);
        expect(document.getElementById('auth-box').className).not.toMatch(/animate-pulse/);
    });

    it('GIVEN ARCHIVED roster THEN renders UNARCHIVE ROSTER button', () => {
        const mockRoster = {
            id: "r-101", mapName: "Ascent", status: "ARCHIVED", members: [],
            _links: { unarchive: { href: "/api/v1/rosters/r-101/unarchive", method: "POST" } }
        };
        renderRosterUI(mockRoster);
        const unarchiveBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'UNARCHIVE ROSTER');
        expect(unarchiveBtn).not.toBeNull();
        expect(unarchiveBtn.className).toContain('bg-blue-600');
    });

    it('GIVEN DRAFT roster THEN does NOT render UNARCHIVE ROSTER button', () => {
        const mockRoster = {
            id: "r-101", mapName: "Ascent", status: "DRAFT", members: [],
            _links: {}
        };
        renderRosterUI(mockRoster);
        const unarchiveBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'UNARCHIVE ROSTER');
        expect(unarchiveBtn).toBeUndefined();
    });

    it('GIVEN empty DRAFT roster (members: []) THEN renders 5 EMPTY slot placeholders', () => {
        const mockRoster = {
            id: "r-101", mapName: "Ascent", status: "DRAFT", members: [],
            _links: { self: { href: "/api/v1/rosters/r-101", method: "GET" } }
        };
        renderRosterUI(mockRoster);
        const grid = document.getElementById('agents-grid');
        expect(grid.innerHTML).toContain('SLOT #1 EMPTY');
        expect(grid.innerHTML).toContain('SLOT #5 EMPTY');
    });

    it('GIVEN roster response with MISSING members field (malformed) THEN does not crash and renders empty slots', () => {
        const malformedRoster = {
            id: "r-101", mapName: "Ascent", status: "DRAFT",
            _links: { self: { href: "/api/v1/rosters/r-101", method: "GET" } }
        };
        expect(() => renderRosterUI(malformedRoster)).not.toThrow();
        expect(document.getElementById('agents-grid').innerHTML).toContain('SLOT #1 EMPTY');
    });
});

describe('Match submission result validation (no false success card)', () => {
    it('GIVEN a well-formed result THEN it is valid', () => {
        expect(isValidMatchResult({ matchId: 'm-1', deltaRR: 17, tierStatus: 'MAINTAINED' })).toBe(true);
    });

    it('GIVEN negative deltaRR THEN still valid', () => {
        expect(isValidMatchResult({ deltaRR: -12, tierStatus: 'DEMOTE' })).toBe(true);
    });

    it('GIVEN error body (no deltaRR/tierStatus) THEN invalid -> must NOT render green', () => {
        const errorBody = { _embedded: { errors: [{ message: 'Roster must be LOCKED' }] } };
        expect(isValidMatchResult(errorBody)).toBe(false);
    });

    it('GIVEN deltaRR missing or non-numeric THEN invalid', () => {
        expect(isValidMatchResult({ tierStatus: 'MAINTAINED' })).toBe(false);
        expect(isValidMatchResult({ deltaRR: 'not-a-number', tierStatus: 'MAINTAINED' })).toBe(false);
        expect(isValidMatchResult({ deltaRR: NaN, tierStatus: 'MAINTAINED' })).toBe(false);
    });

    it('GIVEN null/undefined body THEN invalid', () => {
        expect(isValidMatchResult(null)).toBe(false);
        expect(isValidMatchResult(undefined)).toBe(false);
        expect(isValidMatchResult({})).toBe(false);
    });
});

describe('resolveHalUrl (follow links, never rebuild routes)', () => {
    it('GIVEN an absolute cross-service href THEN used verbatim (frontend need not know the host)', () => {
        expect(resolveHalUrl('http://analytics.internal/api/v1/matches/submit'))
            .toBe('http://analytics.internal/api/v1/matches/submit');
        expect(resolveHalUrl('https://svc.gcp.example/submit'))
            .toBe('https://svc.gcp.example/submit');
    });

    it('GIVEN a service-relative href THEN prefixed with the roster service base', () => {
        const out = resolveHalUrl('/api/v1/rosters/r-101/lock');
        expect(out.endsWith('/api/v1/rosters/r-101/lock')).toBe(true);
        expect(out).not.toBe('/api/v1/rosters/r-101/lock'); // something was prefixed
    });
});

describe('HATEOAS Captain Transfer (/rosters/{id}/captain)', () => {
    const baseMembers = [
        { slot: 1, playerId: 'p-001', playerTag: 'ProGamer#EUW', agentKey: 'jett', roleType: 'CAPTAIN' },
        { slot: 2, playerId: 'p-002', playerTag: 'Tactician#UA', agentKey: 'omen', roleType: 'PLAYER' }
    ];

    beforeEach(() => {
        localStorage.clear();
        localStorage.setItem('jwt_token', 'jwt-token-for-ProGamer#EUW');
        localStorage.setItem('user_id', 'p-001');
        document.body.innerHTML = `
            <div id="env-mode-badge"></div>
            <div id="auth-box"></div>
            <div id="user-select"></div>
            <div id="roster-header"></div>
            <div id="agents-grid"></div>
            <div id="hateoas-actions"></div>
            <div id="match-result-card"></div>
        `;
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('GIVEN Roster WITH _links.transfer_captain THEN renders MAKE CAPTAIN button only for non-captain members', () => {
        const roster = {
            id: 'r-101',
            captainId: 'p-001',
            mapName: 'Ascent',
            status: 'DRAFT',
            members: baseMembers,
            _links: {
                self: { href: '/api/v1/rosters/r-101', method: 'GET' },
                transfer_captain: { href: '/api/v1/rosters/r-101/captain', method: 'PUT' }
            }
        };

        renderRosterUI(roster);

        const buttons = document.querySelectorAll('.transfer-captain-btn');
        expect(buttons.length).toBe(1);
        expect(buttons[0].dataset.playerId).toBe('p-002');
        expect(buttons[0].textContent.trim()).toBe('MAKE CAPTAIN');
    });

    it('GIVEN Roster WITHOUT _links.transfer_captain THEN does NOT render MAKE CAPTAIN buttons', () => {
        const roster = {
            id: 'r-101',
            captainId: 'p-001',
            mapName: 'Ascent',
            status: 'DRAFT',
            members: baseMembers,
            _links: {
                self: { href: '/api/v1/rosters/r-101', method: 'GET' }
            }
        };

        renderRosterUI(roster);

        expect(document.querySelectorAll('.transfer-captain-btn').length).toBe(0);
    });

    it('GIVEN 200 OK on transferCaptain THEN executes PUT via _links and performs Re-GET updating DOM _links', async () => {
        const initialRoster = {
            id: 'r-101',
            captainId: 'p-001',
            mapName: 'Ascent',
            status: 'DRAFT',
            members: baseMembers,
            _links: {
                self: { href: '/api/v1/rosters/r-101', method: 'GET' },
                transfer_captain: { href: '/api/v1/rosters/r-101/captain', method: 'PUT' },
                lock_in: { href: '/api/v1/rosters/r-101/lock', method: 'POST' }
            }
        };
        const updatedRoster = {
            id: 'r-101',
            captainId: 'p-002',
            mapName: 'Ascent',
            status: 'DRAFT',
            members: [
                { slot: 1, playerId: 'p-001', playerTag: 'ProGamer#EUW', agentKey: 'jett', roleType: 'PLAYER' },
                { slot: 2, playerId: 'p-002', playerTag: 'Tactician#UA', agentKey: 'omen', roleType: 'CAPTAIN' }
            ],
            _links: {
                self: { href: '/api/v1/rosters/r-101', method: 'GET' }
            }
        };

        renderRosterUI(initialRoster);
        expect(document.querySelectorAll('.transfer-captain-btn').length).toBe(1);
        expect(document.getElementById('lock-btn')).not.toBeNull();

        const fetchSpy = vi.spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(new Response(null, { status: 200 }))
            .mockResolvedValueOnce(new Response(JSON.stringify(updatedRoster), {
                status: 200,
                headers: { 'Content-Type': 'application/json' }
            }));

        const result = await transferCaptain('p-002', initialRoster);

        expect(result).toEqual({ ok: true, status: 200 });
        expect(fetchSpy).toHaveBeenCalledTimes(2);

        const [putUrl, putOptions] = fetchSpy.mock.calls[0];
        expect(putUrl).toBe(resolveHalUrl('/api/v1/rosters/r-101/captain'));
        expect(putOptions.method).toBe('PUT');
        expect(JSON.parse(putOptions.body)).toEqual({ newCaptainId: 'p-002' });
        expect(putOptions.headers['X-Player-Id']).toBe('p-001');
        expect(putOptions.headers['Authorization']).toBe('Bearer jwt-token-for-ProGamer#EUW');

        const [regetUrl, regetOptions] = fetchSpy.mock.calls[1];
        expect(regetUrl).toBe(resolveHalUrl('/api/v1/rosters/r-101'));
        expect(regetOptions.headers['X-Player-Id']).toBe('p-001');

        expect(document.querySelectorAll('.transfer-captain-btn').length).toBe(0);
        expect(document.getElementById('lock-btn')).toBeNull();
    });

    it.each([
        [400, 'SELF_CAPTAIN_TRANSFER', 'newCaptainId must differ from the current captain ID'],
        [403, 'FORBIDDEN_NOT_CAPTAIN', 'Only roster captain (p-001) can perform this action'],
        [409, 'ROSTER_NOT_IN_DRAFT', 'Cannot transfer captain when roster status is LOCKED']
    ])('GIVEN API error %i (%s) THEN renders error card without Re-GET', async (status, code, message) => {
        const roster = {
            id: 'r-101',
            captainId: 'p-001',
            mapName: 'Ascent',
            status: 'DRAFT',
            members: baseMembers,
            _links: {
                transfer_captain: { href: '/api/v1/rosters/r-101/captain', method: 'PUT' }
            }
        };

        const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
            new Response(JSON.stringify({ code, message }), {
                status,
                headers: { 'Content-Type': 'application/json' }
            })
        );

        const result = await transferCaptain('p-002', roster);

        expect(result).toEqual({ ok: false, status, code, message });
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        const card = document.getElementById('match-result-card');
        expect(card.textContent).toContain('Transfer Captain Failed');
        expect(card.textContent).toContain(message);
    });
});

/*
 * Draws the last twelve months of GitHub contributions as a planetary system.
 * Weeks turn clockwise from the top, the seven orbits are the days of the week, and every day with
 * activity is a star whose size follows the number of contributions.
 *
 * Usage: GITHUB_TOKEN=… node scripts/orbit.mjs <output folder>
 * No dependency: plain Node 20+. Run every day by .github/workflows/orbit.yml.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const LOGIN = process.env.GITHUB_REPOSITORY_OWNER ?? 'Mazlai';
const OUTPUT = process.argv[2] ?? 'dist';
const MAX_LANGUAGES = 5;

const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif`;
const LANGUAGE_COLORS = ['#ff5c50', '#fb923c', '#facc15', '#4ade80', '#60a5fa', '#71717a'];
const STAR_COLORS = {
    FIRST_QUARTILE: '#ff6a5c',
    SECOND_QUARTILE: '#ff9a87',
    THIRD_QUARTILE: '#ffc9bc',
    FOURTH_QUARTILE: '#fff1ec',
};

const QUERY = `
    query ($login: String!) {
        user(login: $login) {
            contributionsCollection {
                contributionCalendar {
                    totalContributions
                    weeks { contributionDays { date contributionCount contributionLevel weekday } }
                }
                commitContributionsByRepository(maxRepositories: 100) {
                    repository { primaryLanguage { name } }
                    contributions { totalCount }
                }
            }
        }
    }
`;

/*---| Data |---*/

async function fetchContributions() {
    const response = await fetch('https://api.github.com/graphql', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
            'Content-Type': 'application/json',
            'User-Agent': 'profile-orbit',
        },
        body: JSON.stringify({ query: QUERY, variables: { login: LOGIN } }),
    });
    const { data, errors } = await response.json();
    if (!response.ok || errors || !data?.user) {
        throw new Error(`GitHub API: ${response.status} ${JSON.stringify(errors ?? data)}`);
    }
    return data.user.contributionsCollection;
}

/** Longest and current runs of consecutive active days. Today may still be empty without ending the current one. */
function measureStreaks(days) {
    let longest = 0;
    let run = 0;
    let current = 0;
    days.forEach((day, index) => {
        const isToday = index === days.length - 1;
        run = day.contributionCount > 0 ? run + 1 : 0;
        longest = Math.max(longest, run);
        if (run || !isToday) current = run;
    });
    return { longest, current };
}

function summarise({ contributionCalendar, commitContributionsByRepository }) {
    const { weeks, totalContributions } = contributionCalendar;
    const days = weeks.flatMap((week) => week.contributionDays);
    const activeDays = days.filter((day) => day.contributionCount > 0);
    const busiest = activeDays.reduce(
        (best, day) => (day.contributionCount > (best?.contributionCount ?? 0) ? day : best),
        null,
    );

    const commits = new Map();
    for (const { repository, contributions } of commitContributionsByRepository) {
        const name = repository.primaryLanguage?.name;
        if (name) commits.set(name, (commits.get(name) ?? 0) + contributions.totalCount);
    }
    const ranked = [...commits].sort((a, b) => b[1] - a[1]);
    const others = ranked.slice(MAX_LANGUAGES).reduce((sum, [, count]) => sum + count, 0);
    const languages = ranked.slice(0, MAX_LANGUAGES);
    if (others) languages.push(['Other', others]);

    return {
        weeks,
        total: totalContributions,
        activeDays: activeDays.length,
        busiest,
        streaks: measureStreaks(days),
        languages,
    };
}

/*---| Drawing |---*/

const round = (value) => Math.round(value * 10) / 10;
const escape = (text) => String(text).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const formatDate = (date, options) =>
    new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', ...options });

/** Deterministic pseudo-random sequence, so the background stars do not move from one day to the next. */
function createRandom(seed) {
    let state = seed;
    return () => {
        state = (state * 16807) % 2147483647;
        return state / 2147483647;
    };
}

/** Background stars, kept away from the text block. */
function drawSky(width, height, [left, top, blockWidth]) {
    const random = createRandom(77);
    return Array.from({ length: Math.round((width * height) / 4200) }, () => {
        const [x, y, size, opacity] = [random() * width, random() * height, random(), random()];
        if (x > left - 8 && x < left + blockWidth && y > top - 8 && y < top + 280) return '';
        return `<circle cx="${round(x)}" cy="${round(y)}" r="${round(0.4 + size * 0.5)}" opacity="${round(0.15 + opacity * 0.35)}"/>`;
    }).join('');
}

function drawOrbit(weeks, cx, cy) {
    const INNER = 54;
    const STEP = 13;
    const GAP = 18; // degrees left open at the top, between a year ago and today
    const polar = (index, radius) => {
        const degrees = -90 + GAP / 2 + ((360 - GAP) * (index + 0.5)) / weeks.length;
        const radians = (degrees * Math.PI) / 180;
        return [round(cx + Math.cos(radians) * radius), round(cy + Math.sin(radians) * radius)];
    };

    const rings = Array.from(
        { length: 7 },
        (_, day) => `<circle cx="${cx}" cy="${cy}" r="${INNER + day * STEP}"/>`,
    ).join('');

    let quiet = '';
    let halos = '';
    let stars = '';
    let months = '';
    let lastMonth = null;
    let lastLabel = -3;

    weeks.forEach((week, index) => {
        for (const day of week.contributionDays) {
            const [x, y] = polar(index, INNER + day.weekday * STEP);
            if (!day.contributionCount) {
                quiet += `<circle cx="${x}" cy="${y}" r=".9"/>`;
                continue;
            }
            const size = round(Math.min(5.4, 1.7 + Math.log2(day.contributionCount) * 0.55));
            const color = STAR_COLORS[day.contributionLevel] ?? STAR_COLORS.FIRST_QUARTILE;
            halos += `<circle cx="${x}" cy="${y}" r="${round(size * 3)}"/>`;
            stars += `<circle class="star" style="animation-delay:${-((index * 7 + day.weekday * 13) % 50) / 10}s" cx="${x}" cy="${y}" r="${size}" fill="${color}"/>`;
        }

        const { date } = week.contributionDays[0];
        const month = date.slice(0, 7);
        if (month !== lastMonth && index - lastLabel >= 3 && index < weeks.length - 1) {
            if (index > 0 || Number(date.slice(8)) <= 14) {
                const [x, y] = polar(index, INNER + 6 * STEP + 18);
                months += `<text x="${x}" y="${round(y + 3.5)}">${formatDate(date, { month: 'short' }).slice(0, 3)}</text>`;
                lastLabel = index;
            }
        }
        lastMonth = month;
    });

    return `
    <g fill="none" stroke="#fff" stroke-opacity=".05">${rings}</g>
    <g fill="#fff" opacity=".2">${quiet}</g>
    <g fill="url(#halo)">${halos}</g>
    ${stars}
    <g class="month" text-anchor="middle">${months}</g>
    <circle cx="${cx}" cy="${cy}" r="46" fill="url(#glow)"/>
    <circle cx="${cx}" cy="${cy}" r="29" fill="url(#planet)"/>
    <g clip-path="url(#disc)" fill="none" stroke-linecap="round" transform="rotate(-20 ${cx} ${cy})">
        <path d="M${cx - 30} ${cy - 13}q15 5 32 1t30 2" stroke="#4d140f" stroke-width="6" opacity=".55"/>
        <path d="M${cx - 30} ${cy + 3}q18-6 34 0t28-2" stroke="#dc9e7a" stroke-width="5" opacity=".35"/>
        <path d="M${cx - 30} ${cy + 16}q14 4 30 0t32 1" stroke="#4d140f" stroke-width="5" opacity=".5"/>
    </g>
    <circle cx="${cx}" cy="${cy}" r="29" fill="url(#shade)"/>`;
}

function drawFigures(summary, x, y, width) {
    const { total, activeDays, busiest, streaks, languages } = summary;
    const sum = languages.reduce((all, [, count]) => all + count, 0);

    let bar = '';
    let legend = '';
    let offset = 0;
    const columns = 3;
    const columnWidth = width / columns;
    languages.forEach(([name, count], index) => {
        const color = LANGUAGE_COLORS[name === 'Other' ? LANGUAGE_COLORS.length - 1 : index];
        const length = (count / sum) * width;
        bar += `<rect x="${round(x + offset)}" y="${y + 172}" width="${round(Math.max(1, length - 2))}" height="8" fill="${color}"/>`;
        offset += length;

        const left = x + (index % columns) * columnWidth;
        const top = y + 204 + Math.floor(index / columns) * 24;
        legend += `<circle cx="${round(left + 4)}" cy="${top - 4}" r="4" fill="${color}"/>`
            + `<text class="legend" x="${round(left + 14)}" y="${top}">${escape(name)}</text>`;
    });

    const peak = busiest
        ? `${formatDate(busiest.date, { day: 'numeric', month: 'long' })}, with ${busiest.contributionCount}`
        : 'still to come';
    const inDays = (count) => `${count} day${count > 1 ? 's' : ''}`;
    const streak = `Longest streak: ${inDays(streaks.longest)}.`
        + (streaks.current ? ` Current one: ${inDays(streaks.current)}.` : '');

    return `
    <text class="total" x="${x - 2}" y="${y + 40}" fill="url(#accent)">${total.toLocaleString('en-GB')}</text>
    <text class="lead" x="${x}" y="${y + 68}">contributions in the last 12 months</text>
    <text class="note" x="${x}" y="${y + 92}">${activeDays} active days. Busiest: ${peak}.</text>
    <text class="note" x="${x}" y="${y + 114}">${streak}</text>
    <text class="label" x="${x}" y="${y + 160}">Commits by main language of the repository</text>
    <clipPath id="bar"><rect x="${x}" y="${y + 172}" width="${width - 2}" height="8" rx="4"/></clipPath>
    <g clip-path="url(#bar)">${bar}</g>
    ${legend}`;
}

function drawPanel(summary, { width, height, orbit, figures, captionLines, captionY }) {
    const [cx, cy] = orbit;
    const description = `${summary.total} contributions in the last 12 months, over ${summary.activeDays} active days, with a longest streak of ${summary.streaks.longest}. `
        + `Languages by commits: ${summary.languages.map(([name]) => name).join(', ')}.`;

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escape(description)}">
    <style>
        text { font-family: ${FONT}; fill: #f4f4f5; }
        .total { font-size: 56px; font-weight: 700; letter-spacing: -1px; fill: url(#accent); }
        .lead { font-size: 18px; font-weight: 600; }
        .note { font-size: 14px; fill: #a1a1aa; }
        .label { font-size: 12.5px; fill: #a1a1aa; }
        .legend { font-size: 13px; fill: #d4d4d8; }
        .month { font-size: 10.5px; }
        .month text { fill: #8b8b94; }
        .star { animation: twinkle 5s ease-in-out infinite; }
        @keyframes twinkle { 50% { opacity: .55; } }
        @media (prefers-reduced-motion: reduce) { .star { animation: none; } }
    </style>
    <defs>
        <radialGradient id="nebula" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${width * 0.45}">
            <stop stop-color="#5a1216" stop-opacity=".42"/><stop offset=".55" stop-color="#2a0f2c" stop-opacity=".25"/><stop offset="1" stop-color="#0b0b0c" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="glow"><stop offset=".58" stop-color="#ff3b3b" stop-opacity=".5"/><stop offset="1" stop-color="#ff3b3b" stop-opacity="0"/></radialGradient>
        <radialGradient id="halo"><stop offset=".2" stop-color="#ff3b3b" stop-opacity=".6"/><stop offset=".55" stop-color="#ff3b3b" stop-opacity=".16"/><stop offset="1" stop-color="#ff3b3b" stop-opacity="0"/></radialGradient>
        <radialGradient id="planet" cx=".3" cy=".3" r=".8"><stop stop-color="#e08a63"/><stop offset=".5" stop-color="#99422b"/><stop offset="1" stop-color="#4d170f"/></radialGradient>
        <radialGradient id="shade" cx=".22" cy=".25" r=".95"><stop offset=".38" stop-color="#0b0b0c" stop-opacity="0"/><stop offset=".85" stop-color="#0b0b0c" stop-opacity=".93"/></radialGradient>
        <linearGradient id="accent"><stop stop-color="#fff"/><stop offset=".6" stop-color="#ff9a87"/><stop offset="1" stop-color="#ff4a44"/></linearGradient>
        <clipPath id="disc"><circle cx="${cx}" cy="${cy}" r="29"/></clipPath>
        <clipPath id="panel"><rect width="${width}" height="${height}" rx="14"/></clipPath>
    </defs>
    <g clip-path="url(#panel)">
        <rect width="${width}" height="${height}" fill="#0b0b0c"/>
        <rect width="${width}" height="${height}" fill="url(#nebula)"/>
        <g fill="#fff">${drawSky(width, height, figures)}</g>
    </g>
    <rect x=".5" y=".5" width="${width - 1}" height="${height - 1}" rx="13.5" fill="none" stroke="#fff" stroke-opacity=".1"/>
    ${drawOrbit(summary.weeks, cx, cy)}
    ${drawFigures(summary, ...figures)}
    ${captionLines.map((line, index) => `<text class="note" x="${figures[0]}" y="${captionY + index * 20}">${line}</text>`).join('')}
</svg>
`;
}

const summary = summarise(await fetchContributions());

await mkdir(OUTPUT, { recursive: true });
await writeFile(join(OUTPUT, 'orbit.svg'), drawPanel(summary, {
    width: 860,
    height: 360,
    orbit: [205, 180],
    figures: [436, 38, 370],
    captionLines: ['Each star is an active day: the bigger, the busier.'],
    captionY: 318,
}));
await writeFile(join(OUTPUT, 'orbit-mobile.svg'), drawPanel(summary, {
    width: 420,
    height: 680,
    orbit: [210, 190],
    figures: [32, 372, 356],
    captionLines: ['Each star is an active day:', 'the bigger, the busier.'],
    captionY: 634,
}));

console.log(`${summary.total} contributions, ${summary.activeDays} active days, written to ${OUTPUT}`);

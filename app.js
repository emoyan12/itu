document.addEventListener('DOMContentLoaded', () => {
    const feed = document.getElementById('feed');
    const skeleton = document.getElementById('skeleton-container');
    const errorContainer = document.getElementById('error-container');
    const errorDetail = document.getElementById('error-detail');
    const retryBtn = document.getElementById('retry-btn');
    const loadMoreContainer = document.getElementById('load-more-container');
    const loadMoreBtn = document.getElementById('load-more-btn');
    const newTweetsBanner = document.getElementById('new-tweets-banner');
    const tabContainer = document.getElementById('account-tabs');

    const TARGET_ACCOUNTS = ['L_port8000', 'L_port1194', 'L_port8080'];
    const YAHOO_API = 'https://search.yahoo.co.jp/realtime/api/v1/pagination';

    // Detect if local server proxy is available
    let useLocalProxy = true;
    const LOCAL_API = '/api/tweets';

    // External CORS proxies as fallback (for static hosting)
    const CORS_PROXIES = [
        url => `https://corsproxy.io/?${encodeURIComponent(url)}`,
        url => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
    ];

    let allTweets = [];
    let displayedTweets = [];
    let currentFilter = 'all';
    let currentPage = 0;
    let isLoading = false;
    let pendingNewTweets = [];
    let proxyIndex = 0;
    let refreshTimer = null;
    const TWEETS_PER_PAGE = 40;
    const REFRESH_INTERVAL = 60000;

    // --- Sanitize ---
    function sanitize(str) {
        if (!str) return '';
        const d = document.createElement('div');
        d.textContent = str;
        return d.innerHTML;
    }

    // --- Build query ---
    function buildQuery(accounts) {
        return accounts.map(a => `ID:${a}`).join(' OR ');
    }

    // --- Fetch via local server proxy ---
    async function fetchViaLocalProxy(query, start) {
        const params = new URLSearchParams({ p: query, results: String(TWEETS_PER_PAGE), start: String(start) });
        const res = await fetch(`${LOCAL_API}?${params}`);
        if (!res.ok) throw new Error(`Local proxy error: ${res.status}`);
        return await res.json();
    }

    // --- Fetch via external CORS proxy ---
    async function fetchViaCorsProxy(url) {
        for (let i = 0; i < CORS_PROXIES.length; i++) {
            const idx = (proxyIndex + i) % CORS_PROXIES.length;
            try {
                const proxied = CORS_PROXIES[idx](url);
                const res = await fetch(proxied);
                if (res.ok) {
                    proxyIndex = idx;
                    return await res.json();
                }
            } catch (_) { /* try next */ }
        }
        throw new Error('All CORS proxies failed');
    }

    // --- Fetch a single page of tweets ---
    async function fetchPage(query, start) {
        if (useLocalProxy) {
            try {
                return await fetchViaLocalProxy(query, start);
            } catch (e) {
                console.warn('Local proxy failed, trying CORS proxies...', e.message);
                useLocalProxy = false;
            }
        }
        const url = `${YAHOO_API}?p=${encodeURIComponent(query)}&results=${TWEETS_PER_PAGE}&start=${start}`;
        return await fetchViaCorsProxy(url);
    }

    // --- Fetch tweets ---
    async function fetchTweets(isRefresh = false) {
        if (isLoading) return;
        isLoading = true;

        if (!isRefresh) {
            skeleton.style.display = 'block';
            feed.innerHTML = '';
            errorContainer.style.display = 'none';
            loadMoreContainer.style.display = 'none';
        }

        try {
            const query = buildQuery(TARGET_ACCOUNTS);
            const starts = [1, 41, 81, 121, 161];
            const results = await Promise.allSettled(
                starts.map(start => fetchPage(query, start))
            );

            let entries = [];
            results.forEach(r => {
                if (r.status === 'fulfilled' && r.value?.timeline?.entry) {
                    entries.push(...r.value.timeline.entry);
                }
            });

            // Deduplicate by tweet URL
            const seen = new Set();
            entries = entries.filter(e => {
                const key = e.url || `${e.screenName}-${e.createdAt}`;
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
            });

            // Sort newest first
            entries.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

            if (isRefresh && allTweets.length > 0) {
                const existingIds = new Set(allTweets.map(t => t.url || `${t.screenName}-${t.createdAt}`));
                const newOnes = entries.filter(e => !existingIds.has(e.url || `${e.screenName}-${e.createdAt}`));
                if (newOnes.length > 0) {
                    pendingNewTweets = newOnes;
                    newTweetsBanner.style.display = 'block';
                    newTweetsBanner.querySelector('span').textContent = `${newOnes.length}件の新しいポストを表示`;
                }
            } else {
                allTweets = entries;
                currentPage = 0;
                renderFiltered();
            }

            // Update sidebar avatars/names from data
            updateAccountInfo(entries);

            skeleton.style.display = 'none';
        } catch (err) {
            console.error('Fetch error:', err);
            skeleton.style.display = 'none';
            if (!isRefresh) {
                errorContainer.style.display = 'block';
                errorDetail.textContent = err.message;
            }
        }
        isLoading = false;
    }

    // --- Update sidebar account info ---
    function updateAccountInfo(entries) {
        TARGET_ACCOUNTS.forEach(account => {
            const entry = entries.find(e => e.screenName === account);
            if (entry) {
                const avatarEl = document.getElementById(`avatar-${account}`);
                const nameEl = document.getElementById(`name-${account}`);
                if (avatarEl && entry.profileImage) avatarEl.src = entry.profileImage;
                if (nameEl && entry.name) nameEl.textContent = entry.name;
            }
        });
    }

    // --- Filter and render ---
    function renderFiltered() {
        let filtered = allTweets;
        if (currentFilter !== 'all') {
            filtered = allTweets.filter(t => t.screenName === currentFilter);
        }
        displayedTweets = filtered;
        currentPage = 0;
        feed.innerHTML = '';
        renderPage();
    }

    function renderPage() {
        const start = currentPage * TWEETS_PER_PAGE;
        const end = start + TWEETS_PER_PAGE;
        const slice = displayedTweets.slice(start, end);

        if (slice.length === 0 && currentPage === 0) {
            feed.innerHTML = '<div style="text-align:center;padding:40px;color:var(--text-secondary);">ツイートが見つかりませんでした</div>';
            loadMoreContainer.style.display = 'none';
            return;
        }

        slice.forEach((entry, i) => {
            const el = createTweetElement(entry, i);
            feed.appendChild(el);
        });

        if (end < displayedTweets.length) {
            loadMoreContainer.style.display = 'block';
        } else {
            loadMoreContainer.style.display = 'none';
        }
    }

    // --- Time formatting ---
    function formatTime(iso) {
        const d = new Date(iso);
        const now = new Date();
        const sec = Math.floor((now - d) / 1000);
        if (sec < 60) return `${sec}秒`;
        const min = Math.floor(sec / 60);
        if (min < 60) return `${min}分`;
        const hr = Math.floor(min / 60);
        if (hr < 24) return `${hr}時間`;
        const days = Math.floor(hr / 24);
        if (days < 7) return `${days}日`;
        return `${d.getMonth() + 1}月${d.getDate()}日`;
    }

    function formatNumber(n) {
        if (!n || n === 0) return '';
        if (n >= 10000) return (n / 10000).toFixed(1) + '万';
        if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
        return String(n);
    }

    // --- Create tweet element ---
    function createTweetElement(entry, index) {
        const div = document.createElement('div');
        div.className = 'tweet';
        div.style.animationDelay = `${Math.min(index * 0.05, 0.5)}s`;

        const name = sanitize(entry.name);
        const handle = sanitize(entry.screenName);
        const time = formatTime(entry.createdAt);
        const profileImg = entry.profileImage || 'https://abs.twimg.com/sticky/default_profile_images/default_profile_400x400.png';

        // Badge
        let badge = '';
        if (entry.badge?.type === 'blue') badge = '<i class="fa-solid fa-circle-check verified-badge" style="color:#1d9bf0"></i>';
        else if (entry.badge?.type === 'business') badge = '<i class="fa-solid fa-square-check verified-badge" style="color:#eed648"></i>';

        // Text with highlighted hashtags and mentions
        let text = sanitize(entry.displayText || '');
        text = text.replace(/#([\w\u3041-\u309F\u30A1-\u30FF\u4E00-\u9FFF]+)/g, '<span class="hashtag">#$1</span>');
        text = text.replace(/@([\w]+)/g, '<span class="mention">@$1</span>');

        // Media
        let media = '';
        if (entry.media?.length > 0) {
            const url = entry.media[0]?.item?.mediaUrl;
            if (url) media = `<div class="tweet-media"><img src="${sanitize(url)}" alt="Media" loading="lazy"></div>`;
        }

        const reply = formatNumber(entry.replyCount);
        const rt = formatNumber(entry.rtCount);
        const like = formatNumber(entry.favoriteCount);

        div.innerHTML = `
            <div class="tweet-avatar">
                <div class="avatar"><img src="${sanitize(profileImg)}" alt="${handle}"></div>
            </div>
            <div class="tweet-content">
                <div class="tweet-header">
                    <span class="tweet-name">${name}</span>
                    ${badge}
                    <span class="tweet-handle">@${handle}</span>
                    <span class="tweet-time">· ${time}</span>
                </div>
                <div class="tweet-text">${text}</div>
                ${media}
                <div class="tweet-actions">
                    <div class="action reply"><i class="fa-regular fa-comment"></i><span>${reply}</span></div>
                    <div class="action repost"><i class="fa-solid fa-retweet"></i><span>${rt}</span></div>
                    <div class="action like"><i class="fa-regular fa-heart"></i><span>${like}</span></div>
                    <div class="action view"><i class="fa-solid fa-chart-simple"></i><span></span></div>
                    <div class="action share"><i class="fa-solid fa-arrow-up-from-bracket"></i></div>
                </div>
            </div>
        `;

        // Click to open original post
        div.addEventListener('click', (e) => {
            if (e.target.closest('.action')) return;
            if (entry.url) window.open(entry.url, '_blank', 'noopener');
        });

        return div;
    }

    // --- Tab switching ---
    tabContainer.addEventListener('click', (e) => {
        const tab = e.target.closest('.account-tab');
        if (!tab) return;
        tabContainer.querySelectorAll('.account-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        currentFilter = tab.dataset.account;
        renderFiltered();
        // Scroll to top
        document.getElementById('timeline-main').scrollTo({ top: 0, behavior: 'smooth' });
    });

    // --- New tweets banner ---
    newTweetsBanner.addEventListener('click', () => {
        allTweets = [...pendingNewTweets, ...allTweets];
        pendingNewTweets = [];
        newTweetsBanner.style.display = 'none';
        renderFiltered();
        document.getElementById('timeline-main').scrollTo({ top: 0, behavior: 'smooth' });
    });

    // --- Load more ---
    loadMoreBtn.addEventListener('click', () => {
        currentPage++;
        renderPage();
    });

    // --- Retry ---
    retryBtn.addEventListener('click', () => {
        errorContainer.style.display = 'none';
        fetchTweets();
    });

    // --- Auto refresh ---
    function startAutoRefresh() {
        if (refreshTimer) clearInterval(refreshTimer);
        refreshTimer = setInterval(() => fetchTweets(true), REFRESH_INTERVAL);
    }

    // --- Init ---
    fetchTweets();
    startAutoRefresh();
});

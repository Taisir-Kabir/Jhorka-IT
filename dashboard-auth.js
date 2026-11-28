(() => {
    'use strict';

    const SUPABASE_URL = 'https://xgtmvlmuyeswrcrxhcad.supabase.co';
    const SUPABASE_KEY = 'sb_publishable_SRafhdzD54Ft_PpMtCCKJg_1cq27B_T';
    const role = document.body.dataset.loginRole || document.body.dataset.dashboardRole;
    const unavailableMessage = 'Supabase sign-in could not start because its JavaScript client did not load. Check your internet/CDN access and reopen this page over HTTPS or localhost.';
    document.querySelectorAll('[data-password-toggle]').forEach(toggle => {
        const password = document.getElementById(toggle.getAttribute('aria-controls'));
        if (!password) return;
        toggle.addEventListener('click', () => {
            const shouldShow = password.type === 'password';
            password.type = shouldShow ? 'text' : 'password';
            toggle.setAttribute('aria-pressed', String(shouldShow));
            toggle.setAttribute('aria-label', shouldShow ? 'Hide password' : 'Show password');
        });
    });
    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
        console.error(unavailableMessage);
        const loginMessage = document.getElementById('login-message');
        if (loginMessage) {
            loginMessage.textContent = unavailableMessage;
            loginMessage.className = 'message error';
            const submit = document.querySelector('#login-form button[type="submit"]');
            if (submit) submit.disabled = true;
        }
        const bootstrapError = document.getElementById('dashboard-bootstrap-error');
        if (bootstrapError) bootstrapError.hidden = false;
        return;
    }

    const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
    const routes = {
        student: { login: 'student-login.html', dashboard: 'student-dashboard.html' },
        admin: { login: 'admin-login.html', dashboard: 'admin-dashboard.html' }
    };

    function showMessage(element, text, state) {
        if (!element) return;
        element.textContent = text;
        element.className = `message${state ? ` ${state}` : ''}`;
    }

    async function signOutAndRedirect(path) {
        const { error } = await client.auth.signOut();
        if (error) console.error('Unable to clear the Supabase session:', error);
        window.location.replace(path);
    }

    async function getDashboardUser(expectedRole) {
        const route = routes[expectedRole];
        if (!route) throw new Error('Unsupported dashboard role.');
        const { data: sessionData, error: sessionError } = await client.auth.getSession();
        if (sessionError) throw sessionError;
        if (!sessionData.session) {
            window.location.replace(route.login);
            return null;
        }

        const { data, error } = await client.auth.getUser();
        if (error) throw error;
        const user = data.user;
        const actualRole = user?.app_metadata?.role;
        if (!user || actualRole !== expectedRole) {
            const allowedRoute = actualRole === 'admin' || actualRole === 'student'
                ? routes[actualRole].dashboard
                : route.login;
            await signOutAndRedirect(allowedRoute);
            return null;
        }
        return user;
    }

    async function logout() {
        const { error } = await client.auth.signOut();
        if (error) throw error;
        window.location.replace(routes[role]?.login || 'index.html');
    }

    function showDashboard(shell) {
        shell.hidden = false;
        client.auth.onAuthStateChange(event => {
            if (event === 'SIGNED_OUT') {
                window.location.replace(routes[role]?.login || 'index.html');
            }
        });
        document.querySelectorAll('[data-logout]').forEach(button => {
            button.addEventListener('click', async () => {
                button.disabled = true;
                try {
                    await logout();
                } catch (error) {
                    console.error('Sign out failed:', error);
                    button.disabled = false;
                    showMessage(document.getElementById('dashboard-message'), 'Unable to sign out. Please try again.', 'error');
                }
                
            });
        });

        const sidebar = document.getElementById('dashboard-sidebar');
        const backdrop = document.getElementById('sidebar-backdrop');
        const menuToggle = document.getElementById('menu-toggle');
        const mobileNav = window.matchMedia('(max-width: 760px)');
        const setSidebarOpen = open => {
            sidebar.dataset.open = String(open);
            backdrop.dataset.open = String(open);
            menuToggle.setAttribute('aria-expanded', String(open));
            const hiddenOnMobile = mobileNav.matches && !open;
            sidebar.inert = hiddenOnMobile;
            sidebar.setAttribute('aria-hidden', String(hiddenOnMobile));
        };
        const closeSidebar = () => {
            const wasOpen = sidebar.dataset.open === 'true';
            setSidebarOpen(false);
            if (wasOpen && mobileNav.matches) menuToggle.focus();
        };
        setSidebarOpen(false);
        menuToggle.addEventListener('click', () => {
            const open = sidebar.dataset.open !== 'true';
            setSidebarOpen(open);
        });
        backdrop.addEventListener('click', closeSidebar);
        window.addEventListener('resize', () => {
            if (!mobileNav.matches) {
                sidebar.inert = false;
                sidebar.setAttribute('aria-hidden', 'false');
                backdrop.dataset.open = 'false';
                menuToggle.setAttribute('aria-expanded', 'false');
                sidebar.dataset.open = 'false';
            } else if (sidebar.dataset.open !== 'true') {
                sidebar.inert = true;
                sidebar.setAttribute('aria-hidden', 'true');
            }
        });
        document.querySelectorAll('[data-view]').forEach(button => {
            button.addEventListener('click', () => {
                const view = button.dataset.view;
                document.querySelectorAll('[data-section]').forEach(section => {
                    section.hidden = section.dataset.section !== view;
                });
                document.querySelectorAll('[data-view]').forEach(item => {
                    if (item === button) item.setAttribute('aria-current', 'page');
                    else item.removeAttribute('aria-current');
                });
                document.getElementById('topbar-title').textContent = button.textContent.trim();
                closeSidebar();
            });
        });
    }

    async function initializeLogin() {
        const form = document.getElementById('login-form');
        if (!form) return;
        const message = document.getElementById('login-message');
        const setupForm = document.getElementById('password-setup-form');
        const setupFlow = role === 'student' &&
            new URLSearchParams(window.location.search).get('flow') === 'set-password';
        const { data, error } = await client.auth.getSession();
        if (error) {
            showMessage(message, 'Unable to check your sign-in session. Please reload and try again.', 'error');
            console.error('Session check failed:', error);
            return;
        }

        if (setupFlow) {
            if (!data.session) {
                showMessage(message, 'This invitation or password setup link is invalid or expired. Ask the administrator to resend it.', 'error');
                return;
            }
            const { data: userData, error: userError } = await client.auth.getUser();
            if (userError) {
                showMessage(message, 'Unable to verify your account. Please request a new setup email.', 'error');
                console.error('Invitation user verification failed:', userError);
                return;
            }
            if (userData.user?.app_metadata?.role !== 'student') {
                const { error: signOutError } = await client.auth.signOut();
                if (signOutError) console.error('Invalid invitation session sign out failed:', signOutError);
                showMessage(message, 'This link is not for a student account.', 'error');
                return;
            }

            form.hidden = true;
            setupForm.hidden = false;
            document.getElementById('login-title').textContent = 'Set your password';
            const setupMessage = document.getElementById('password-setup-message');
            setupForm.addEventListener('submit', async event => {
                event.preventDefault();
                const password = setupForm.elements.password.value;
                const confirmation = setupForm.elements.password_confirm.value;
                if (password.length < 8 || password.length > 128) {
                    showMessage(setupMessage, 'Use a password between 8 and 128 characters.', 'error');
                    return;
                }
                if (password !== confirmation) {
                    showMessage(setupMessage, 'The passwords do not match.', 'error');
                    return;
                }
                const button = setupForm.querySelector('button[type="submit"]');
                button.disabled = true;
                showMessage(setupMessage, 'Saving your password…');
                try {
                    const { error: updateError } = await client.auth.updateUser({ password });
                    if (updateError) throw updateError;
                    window.location.replace(routes.student.dashboard);
                } catch (updateError) {
                    console.error('Student password setup failed:', updateError);
                    showMessage(setupMessage, 'Unable to set the password. The setup link may have expired; request a new email and try again.', 'error');
                    button.disabled = false;
                }
            });
            return;
        }

        if (data.session) {
            const { data: userData, error: userError } = await client.auth.getUser();
            if (userError) {
                showMessage(message, 'Unable to verify your account. Please try again.', 'error');
                console.error('User verification failed:', userError);
                return;
            }
            const actualRole = userData.user?.app_metadata?.role;
            if (actualRole === role) {
                window.location.replace(routes[role].dashboard);
                return;
            }
            const { error: signOutError } = await client.auth.signOut();
            if (signOutError) {
                console.error('Session sign out failed:', signOutError);
                showMessage(message, 'Unable to switch accounts. Please try again.', 'error');
                return;
            }
        }

        form.addEventListener('submit', async event => {
            event.preventDefault();
            const button = form.querySelector('button[type="submit"]');
            const email = form.elements.email.value.trim();
            const password = form.elements.password.value;
            if (!email || !form.elements.email.validity.valid || !password) {
                showMessage(message, 'Enter a valid email address and password.', 'error');
                return;
            }

            button.disabled = true;
            showMessage(message, 'Signing in…');
            try {
                const { data: signInData, error: signInError } = await client.auth.signInWithPassword({ email, password });
                if (signInError) throw signInError;
                if (signInData.user?.app_metadata?.role !== role) {
                    const { error: signOutError } = await client.auth.signOut();
                    if (signOutError) throw signOutError;
                    throw new Error(`This account does not have the required ${role} role.`);
                }
                window.location.replace(routes[role].dashboard);
            } catch (error) {
                console.error('Sign in failed:', error);
                showMessage(message, error.message.includes('required') ? error.message : 'Sign in failed. Check your credentials and try again.', 'error');
                button.disabled = false;
            }
        });
    }

    const api = {
        client,
        getDashboardUser,
        showDashboard,
        showMessage
    };
    window.JhorkaDashboardAuth = api;

    if (document.body.dataset.loginRole) {
        initializeLogin().catch(error => {
            console.error('Login initialization failed:', error);
            showMessage(document.getElementById('login-message'), 'Unable to initialize sign in. Reload the page and try again.', 'error');
        });
    }
})();

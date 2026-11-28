(() => {
    'use strict';

    if (!window.JhorkaDashboardAuth) return;
    const { client, getDashboardUser, showDashboard, showMessage } = window.JhorkaDashboardAuth;
    const $ = (selector, root = document) => root.querySelector(selector);
    const create = (tag, text, className) => {
        const element = document.createElement(tag);
        if (text !== undefined) element.textContent = text;
        if (className) element.className = className;
        return element;
    };
    const display = value => value === null || value === undefined || value === '' ? '—' : String(value);
    const date = value => {
        if (!value) return '—';
        const parsed = new Date(value);
        return Number.isNaN(parsed.getTime()) ? '—' : parsed.toLocaleDateString();
    };
    const status = value => {
        const badge = create('span', display(value || 'pending'), 'status');
        badge.classList.add(String(value || 'pending').toLowerCase().replace(/[^a-z-]/g, ''));
        return badge;
    };
    const addCell = (row, value) => row.append(create('td', display(value)));
    const setEmpty = (body, columns, message) => {
        const row = create('tr');
        const cell = create('td', message, 'empty-state');
        cell.colSpan = columns;
        row.append(cell);
        body.replaceChildren(row);
    };
    const fullName = (record, user) => {
        const direct = record.full_name || record.name || record.student_name;
        const composed = [record.first_name, record.last_name].filter(Boolean).join(' ');
        return direct || composed || user.user_metadata?.full_name || 'Student';
    };

    function renderProfile(record, user) {
        const name = fullName(record, user);
        $('#sidebar-name').textContent = name;
        $('#sidebar-email').textContent = user.email || '';
        $('#welcome-heading').textContent = `Welcome, ${name}`;
        const items = [
            ['Full name', name],
            ['Email', user.email],
            ['Phone', record.phone || record.mobile],
            ['Student ID', record.id]
        ];
        const container = $('#overview-profile');
        container.replaceChildren();
        items.forEach(([label, value]) => {
            const item = create('div', undefined, 'profile-item');
            item.append(create('span', label), create('strong', display(value)));
            container.append(item);
        });

        const nameField = $('#profile-name');
        nameField.value = name === 'Student' ? '' : name;
        $('#profile-email').value = user.email || '';
        $('#profile-phone').value = record.phone || record.mobile || '';
        $('#profile-information').value = record.profile_information || record.bio || '';
    }

    function renderCourses(rows, courseTitles) {
        const body = $('#student-courses-table');
        body.replaceChildren();
        if (!rows.length) return setEmpty(body, 3, 'No enrolled courses are linked to your account.');
        rows.forEach(item => {
            const row = create('tr');
            addCell(row, courseTitles.get(String(item.course_id)) || `Course #${item.course_id}`);
            const state = create('td');
            state.append(status(item.status));
            row.append(state);
            addCell(row, date(item.enrolled_at || item.created_at));
            body.append(row);
        });
        $('#student-course-count').textContent = String(rows.length);
    }

    function renderApplications(rows, courseTitles) {
        const body = $('#student-applications-table');
        body.replaceChildren();
        if (!rows.length) return setEmpty(body, 4, 'No applications are linked to your account.');
        rows.forEach(item => {
            const row = create('tr');
            addCell(row, `#${item.id}`);
            addCell(row, courseTitles.get(String(item.course_id)) || `Course #${item.course_id}`);
            addCell(row, date(item.created_at || item.submitted_at));
            const state = create('td');
            state.append(status(item.status));
            row.append(state);
            body.append(row);
        });
        $('#student-application-count').textContent = String(rows.length);
        $('#student-application-status').textContent = String(rows[0].status || 'Pending');
    }

    function renderConsultations(rows) {
        const body = $('#student-consultations-table');
        body.replaceChildren();
        if (!rows.length) return setEmpty(body, 4, 'No consultancy requests are linked to your account.');
        rows.forEach(item => {
            const row = create('tr');
            addCell(row, `#${item.id}`);
            addCell(row, item.interest);
            addCell(row, item.appointment_at ? new Date(item.appointment_at).toLocaleString() : 'Not scheduled');
            const state = create('td');
            state.append(status(item.status));
            row.append(state);
            body.append(row);
        });
    }

    function renderNotifications(rows) {
        const list = $('#student-notifications-list');
        const recent = $('#recent-notifications');
        $('#student-notification-count').textContent = String(rows.length);
        list.replaceChildren();
        recent.replaceChildren();
        if (!rows.length) {
            list.append(create('div', 'There are no notifications yet.', 'empty-state'));
            recent.append(create('p', 'No new updates.'));
            return;
        }
        rows.slice(0, 3).forEach(item => {
            const card = create('article', undefined, 'panel');
            card.append(create('h2', item.title || 'Announcement'));
            card.append(create('p', item.body || '', 'subtle'));
            card.append(create('small', date(item.created_at), 'subtle'));
            recent.append(card.cloneNode(true));
        });
        rows.forEach(item => {
            const card = create('article', undefined, 'panel');
            card.append(create('h2', item.title || 'Announcement'));
            card.append(create('p', item.body || '', 'subtle'));
            card.append(create('small', date(item.created_at), 'subtle'));
            list.append(card);
        });
    }

    async function getRows(query, label) {
        const { data, error } = await query;
        if (error) throw new Error(`${label}: ${error.message}`);
        return data || [];
    }

    function addProfileField(formData, record, keys, value) {
        const key = keys.find(candidate => Object.prototype.hasOwnProperty.call(record, candidate));
        if (key && value !== undefined) formData[key] = value;
    }

    let authorized = false;

    async function initialize() {
        const user = await getDashboardUser('student');
        if (!user) return;
        authorized = true;
        const shell = $('#dashboard-shell');
        showDashboard(shell);

        const { data: student, error: studentError } = await client
            .from('students')
            .select('*')
            .eq('auth_user_id', user.id)
            .maybeSingle();
        if (studentError) throw studentError;

        $('#sidebar-email').textContent = user.email || '';
        if (!student) {
            showMessage($('#dashboard-message'), 'Your student record has not been linked to this account yet. Contact JHORKA IT to verify and link your identity.', 'error');
            return;
        }

        renderProfile(student, user);
        const [courses, applications, consultations, notifications] = await Promise.all([
            getRows(client.from('student_enrollments').select('*').eq('student_id', student.id).order('enrolled_at', { ascending: false }), 'Loading your courses failed'),
            getRows(client.from('admissions').select('*').eq('student_id', student.id).order('created_at', { ascending: false }), 'Loading your applications failed'),
            getRows(client.from('consultations').select('*').eq('student_id', student.id).order('created_at', { ascending: false }), 'Loading your consultancy requests failed'),
            getRows(client.from('student_notifications').select('*').order('created_at', { ascending: false }), 'Loading your notifications failed')
        ]);
        const courseIds = [...new Set([...courses, ...applications]
            .map(item => item.course_id)
            .filter(id => id !== null && id !== undefined))];
        const courseRecords = courseIds.length
            ? await getRows(client.from('courses').select('id, title').in('id', courseIds), 'Loading course titles failed')
            : [];
        const courseTitles = new Map(courseRecords.map(course => [String(course.id), course.title]));
        renderCourses(courses, courseTitles);
        renderApplications(applications, courseTitles);
        renderConsultations(consultations);
        renderNotifications(notifications);
        const { error: accountActivationError } = await client.functions.invoke('admission-accounts', {
            body: { action: 'activate' }
        });
        if (accountActivationError) {
            console.error('Student account status activation failed:', accountActivationError);
            showMessage($('#dashboard-message'), 'Your dashboard is available, but the account status could not be refreshed. Contact the administrator if this continues.', 'error');
        }

        $('#student-profile-form').addEventListener('submit', async event => {
            event.preventDefault();
            const form = event.currentTarget;
            const name = form.elements.full_name.value.trim();
            const phone = form.elements.phone.value.trim();
            const profileInformation = form.elements.profile_information.value.trim();
            if (name.length < 2 || name.length > 120 || phone.length > 30 || profileInformation.length > 1000) {
                showMessage($('#profile-message'), 'Check the name, phone and profile information lengths.', 'error');
                return;
            }

            const patch = {};
            const nameKey = ['full_name', 'name', 'student_name'].find(key => Object.prototype.hasOwnProperty.call(student, key));
            if (nameKey) {
                patch[nameKey] = name;
            } else if (Object.prototype.hasOwnProperty.call(student, 'first_name') &&
                Object.prototype.hasOwnProperty.call(student, 'last_name')) {
                const parts = name.split(/\s+/);
                patch.first_name = parts.shift() || '';
                patch.last_name = parts.join(' ');
            }
            addProfileField(patch, student, ['phone', 'mobile'], phone);
            addProfileField(patch, student, ['profile_information', 'bio'], profileInformation);
            if (!Object.keys(patch).length) {
                showMessage($('#profile-message'), 'This student record has no supported editable profile fields.', 'error');
                return;
            }

            const button = form.querySelector('button[type="submit"]');
            button.disabled = true;
            try {
                const { data, error } = await client
                    .from('students')
                    .update(patch)
                    .eq('id', student.id)
                    .select('*')
                    .single();
                if (error) throw error;
                Object.assign(student, data);
                renderProfile(student, user);
                showMessage($('#profile-message'), 'Profile updated.', 'success');
            } catch (error) {
                console.error('Student profile update failed:', error);
                showMessage($('#profile-message'), 'Unable to update your profile. Check the database setup and try again.', 'error');
            } finally {
                button.disabled = false;
            }
        });

        $('#password-form').addEventListener('submit', async event => {
            event.preventDefault();
            const form = event.currentTarget;
            const password = form.elements.password.value;
            if (password.length < 8 || password.length > 128) {
                showMessage($('#password-message'), 'Use a password between 8 and 128 characters.', 'error');
                return;
            }
            const button = form.querySelector('button[type="submit"]');
            button.disabled = true;
            try {
                const { error } = await client.auth.updateUser({ password });
                if (error) throw error;
                form.reset();
                showMessage($('#password-message'), 'Password updated.', 'success');
            } catch (error) {
                console.error('Student password update failed:', error);
                showMessage($('#password-message'), 'Unable to update the password. Please try again.', 'error');
            } finally {
                button.disabled = false;
            }
        });
    }

    initialize().catch(error => {
        console.error('Student dashboard initialization failed:', error);
        if (authorized) {
            showMessage($('#dashboard-message'), 'Dashboard data could not be loaded. Confirm the dashboard SQL has been applied and try again.', 'error');
        } else {
            window.location.replace('student-login.html');
        }
    });
})();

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
    const nameOf = record => record.full_name || record.name || record.student_name ||
        [record.first_name, record.last_name].filter(Boolean).join(' ') || '—';
    const statusBadge = value => {
        const badge = create('span', display(value || 'pending'), 'status');
        badge.classList.add(String(value || 'pending').toLowerCase().replace(/[^a-z-]/g, ''));
        return badge;
    };
    const accountStatusLabel = value => ({
        pending: 'Pending',
        processing: 'Creating account',
        account_created: 'Account created',
        invitation_sent: 'Invitation sent',
        failed: 'Failed',
        active: 'Active'
    }[value] || 'Pending');
    const accountErrorLabel = value => ({
        invalid_admission_data: 'Application name, email or phone is invalid.',
        duplicate_student_records: 'Duplicate student records need admin review.',
        student_identity_mismatch: 'The application does not match the existing student record.',
        student_account_already_linked: 'This student record is linked to another account.',
        admission_not_approvable: 'Only pending or approved applications can be processed.',
        approval_in_progress: 'Account setup is already running. Refresh and retry shortly.',
        existing_admin_account: 'This email belongs to an administrator.',
        existing_account_role_conflict: 'This email belongs to an account with another role.',
        existing_account_unverified_role: 'This existing account has no trusted student role.',
        invitation_failed: 'Invitation email could not be sent; check Auth SMTP and retry.',
        recovery_email_failed: 'Password setup email failed; check Auth SMTP and retry.',
        profile_link_failed: 'Student profile linking failed; retry after checking the migration.',
        account_setup_failed: 'Account setup failed; retry or contact technical support.'
    }[value] || 'Account setup failed; retry or contact technical support.');
    const cell = (row, value) => row.append(create('td', display(value)));
    const setEmpty = (body, columns, message) => {
        const row = create('tr');
        const empty = create('td', message, 'empty-state');
        empty.colSpan = columns;
        row.replaceChildren(empty);
        body.replaceChildren(row);
    };
    const withMessage = async (label, query) => {
        const { data, error } = await query;
        if (error) throw new Error(`${label}: ${error.message}`);
        return data || [];
    };
    const withCount = async (label, query) => {
        const { count, error } = await query;
        if (error) throw new Error(`${label}: ${error.message}`);
        return count || 0;
    };
    const actions = (row, buttons) => {
        const td = create('td');
        const group = create('div', undefined, 'table-actions');
        buttons.forEach(button => group.append(button));
        td.append(group);
        row.append(td);
    };
    const makeButton = (text, className, handler) => {
        const button = create('button', text, `btn ${className}`);
        button.type = 'button';
        button.addEventListener('click', handler);
        return button;
    };

    let user;
    let students = [];
    let courses = [];
    let admissions = [];
    let consultations = [];
    let contacts = [];
    let notifications = [];

    function renderStudents() {
        const body = $('#admin-students-table');
        const term = $('#student-search').value.trim().toLowerCase();
        const filtered = students.filter(student =>
            [nameOf(student), student.email, student.phone, student.mobile]
                .some(value => String(value || '').toLowerCase().includes(term)));
        body.replaceChildren();
        if (!filtered.length) return setEmpty(body, 4, 'No matching student records.');
        filtered.forEach(student => {
            const row = create('tr');
            cell(row, nameOf(student));
            cell(row, student.email);
            cell(row, student.phone || student.mobile);
            actions(row, [makeButton('View / edit', 'btn-secondary', () => selectStudent(student))]);
            body.append(row);
        });
    }

    function selectStudent(student) {
        const form = $('#admin-student-form');
        $('#student-detail-empty').hidden = true;
        form.hidden = false;
        form.elements.id.value = student.id;
        form.elements.full_name.value = student.full_name || student.name || student.student_name ||
            [student.first_name, student.last_name].filter(Boolean).join(' ');
        form.elements.phone.value = student.phone || student.mobile || '';
        form.dataset.nameKey = ['full_name', 'name', 'student_name'].find(key => Object.prototype.hasOwnProperty.call(student, key)) || '';
        form.dataset.firstNameKey = Object.prototype.hasOwnProperty.call(student, 'first_name') ? 'first_name' : '';
        form.dataset.lastNameKey = Object.prototype.hasOwnProperty.call(student, 'last_name') ? 'last_name' : '';
        form.dataset.phoneKey = ['phone', 'mobile'].find(key => Object.prototype.hasOwnProperty.call(student, key)) || '';
        showMessage($('#admin-student-message'), `${student.email || 'Student record'} selected.`);
    }

    function renderCourses() {
        const body = $('#admin-courses-table');
        body.replaceChildren();
        if (!courses.length) return setEmpty(body, 4, 'No courses were found.');
        courses.forEach(course => {
            const row = create('tr');
            cell(row, course.title);
            cell(row, [
                course.duration,
                course.level,
                course.fee === null || course.fee === undefined ? '' : `Fee: ${course.fee}`,
                course.description
            ].filter(Boolean).join(' · '));
            const availability = create('td');
            availability.append(statusBadge(course.is_archived ? 'archived' : course.is_published ? 'published' : 'unpublished'));
            row.append(availability);
            const edit = makeButton('Edit course', 'btn-secondary', () => editCourse(course));
            const courseActions = [edit];
            if (course.is_archived) {
                courseActions.unshift(makeButton('Restore', 'btn-secondary', () => restoreCourse(course)));
            } else {
                courseActions.unshift(makeButton(course.is_published ? 'Unpublish' : 'Publish', 'btn-secondary', () => setCoursePublished(course)));
                courseActions.push(makeButton('Archive', 'btn-danger', () => archiveCourse(course)));
            }
            actions(row, courseActions);
            body.append(row);
        });
    }

    function renderAdmissions() {
        const body = $('#admin-admissions-table');
        body.replaceChildren();
        if (!admissions.length) return setEmpty(body, 7, 'No applications were found.');
        admissions.forEach(application => {
            const row = create('tr');
            cell(row, `#${application.id}`);
            cell(row, application.student_name || application.email);
            const course = courses.find(item => String(item.id) === String(application.course_id));
            cell(row, course?.title || `Course #${application.course_id}`);
            cell(row, date(application.created_at || application.submitted_at));
            const state = create('td');
            state.append(statusBadge(application.status));
            row.append(state);
            const accountState = create('td');
            accountState.append(statusBadge(accountStatusLabel(application.account_status || 'pending')));
            if (application.account_status_error) {
                accountState.append(create('small', accountErrorLabel(application.account_status_error), 'subtle'));
            }
            row.append(accountState);
            const accountStateValue = application.account_status || 'pending';
            const approveLabel = accountStateValue === 'failed' || accountStateValue === 'account_created'
                ? 'Retry invitation'
                : accountStateValue === 'active'
                ? 'Active'
                : accountStateValue === 'invitation_sent'
                ? 'Invitation sent'
                : accountStateValue === 'processing'
                ? 'Creating account…'
                : 'Approve + invite';
            const approveButton = makeButton(approveLabel, 'btn-secondary', () => approveAdmission(application, approveButton));
            approveButton.disabled = ['active', 'invitation_sent', 'processing'].includes(accountStateValue);
            const decisionLocked = ['processing', 'active', 'invitation_sent', 'account_created'].includes(accountStateValue);
            const rejectButton = makeButton('Reject', 'btn-danger', () => updateAdmission(application, 'rejected'));
            const pendingButton = makeButton('Pending', 'btn-secondary', () => updateAdmission(application, 'pending'));
            rejectButton.disabled = decisionLocked;
            pendingButton.disabled = decisionLocked;
            actions(row, [
                approveButton,
                rejectButton,
                pendingButton
            ]);
            body.append(row);
        });
    }

    function localDateTime(value) {
        if (!value) return '';
        const parsed = new Date(value);
        if (Number.isNaN(parsed.getTime())) return '';
        const offset = parsed.getTimezoneOffset() * 60000;
        return new Date(parsed.getTime() - offset).toISOString().slice(0, 16);
    }

    function renderConsultations() {
        const body = $('#admin-consultations-table');
        body.replaceChildren();
        if (!consultations.length) return setEmpty(body, 6, 'No consultancy requests were found.');
        consultations.forEach(request => {
            const row = create('tr');
            cell(row, `${request.name || 'Request'} (#${request.id})`);
            cell(row, request.student_id || request.email);
            cell(row, request.interest);
            const appointmentCell = create('td');
            const appointment = create('input');
            appointment.type = 'datetime-local';
            appointment.setAttribute('aria-label', `Appointment time for request ${request.id}`);
            appointment.value = localDateTime(request.appointment_at);
            appointmentCell.append(appointment);
            row.append(appointmentCell);
            const state = create('td');
            state.append(statusBadge(request.status));
            row.append(state);
            actions(row, [
                makeButton('Approve / save', 'btn-secondary', () => updateConsultation(request, appointment.value, 'approved')),
                makeButton('Reject', 'btn-danger', () => updateConsultation(request, appointment.value, 'rejected')),
                makeButton('Pending', 'btn-secondary', () => updateConsultation(request, appointment.value, 'pending'))
            ]);
            body.append(row);
        });
    }

    function renderContacts() {
        const body = $('#admin-contacts-table');
        body.replaceChildren();
        if (!contacts.length) return setEmpty(body, 6, 'No contact messages were found.');
        contacts.forEach(message => {
            const row = create('tr');
            cell(row, `${message.name || 'Website visitor'} (${message.email || 'no email'})`);
            cell(row, message.subject);
            cell(row, message.message);
            cell(row, date(message.created_at));
            const state = create('td');
            state.append(statusBadge(message.status || 'unread'));
            row.append(state);
            actions(row, [makeButton('Mark read', 'btn-secondary', () => markContactRead(message))]);
            body.append(row);
        });
    }

    function renderNotifications() {
        const list = $('#admin-notifications-list');
        list.replaceChildren();
        if (!notifications.length) return list.append(create('p', 'No announcements have been published.', 'empty-state'));
        notifications.forEach(item => {
            const card = create('article', undefined, 'panel');
            card.append(create('h2', item.title || 'Announcement'));
            card.append(create('p', item.body || '', 'subtle'));
            card.append(create('small', `${item.student_id ? `Student #${item.student_id}` : 'All students'} · ${date(item.created_at)}`, 'subtle'));
            list.append(card);
        });
    }

    async function refresh() {
        const result = await Promise.all([
            withMessage('Loading students failed', client.from('students').select('*').order('id').limit(1000)),
            withMessage('Loading courses failed', client.from('courses').select('*').order('id').limit(1000)),
            withMessage('Loading applications failed', client.from('admissions').select('*').order('created_at', { ascending: false }).limit(1000)),
            withMessage('Loading consultancy requests failed', client.from('consultations').select('*').order('created_at', { ascending: false }).limit(1000)),
            withMessage('Loading contact messages failed', client.from('contacts').select('*').order('created_at', { ascending: false }).limit(1000)),
            withMessage('Loading notifications failed', client.from('student_notifications').select('*').order('created_at', { ascending: false }).limit(1000)),
            withCount('Counting students failed', client.from('students').select('id', { count: 'exact', head: true })),
            withCount('Counting courses failed', client.from('courses').select('id', { count: 'exact', head: true }).eq('is_archived', false)),
            withCount('Counting applications failed', client.from('admissions').select('id', { count: 'exact', head: true })),
            withCount('Counting pending applications failed', client.from('admissions').select('id', { count: 'exact', head: true }).eq('status', 'pending')),
            withCount('Counting consultancy requests failed', client.from('consultations').select('id', { count: 'exact', head: true }))
        ]);
        [students, courses, admissions, consultations, contacts, notifications] = result.slice(0, 6);
        const [studentCount, courseCount, applicationCount, pendingApplicationCount, consultationCount] = result.slice(6);
        $('#total-students').textContent = String(studentCount);
        $('#total-courses').textContent = String(courseCount);
        $('#total-applications').textContent = String(applicationCount);
        $('#pending-applications').textContent = String(pendingApplicationCount);
        $('#total-consultations').textContent = String(consultationCount);
        renderStudents();
        renderCourses();
        renderAdmissions();
        renderConsultations();
        renderContacts();
        renderNotifications();
    }

    async function runAction(button, label, action) {
        button.disabled = true;
        try {
            await action();
            await refresh();
            showMessage($('#dashboard-message'), label, 'success');
        } catch (error) {
            console.error(`${label} failed:`, error);
            showMessage($('#dashboard-message'), `${label} failed. Check permissions and database setup.`, 'error');
        } finally {
            button.disabled = false;
        }
    }

    function updateAdmission(application, nextStatus) {
        if (
            nextStatus !== 'approved' &&
            ['processing', 'account_created', 'invitation_sent', 'active'].includes(application.account_status)
        ) {
            showMessage($('#dashboard-message'), 'This application already has a student account. Contact the administrator before changing its admission decision.', 'error');
            return;
        }
        runAction(document.activeElement, `Application #${application.id} updated`, async () => {
            const { error } = await client.from('admissions').update({ status: nextStatus }).eq('id', application.id);
            if (error) throw error;
        });
    }

    async function functionErrorMessage(error) {
        const context = error?.context;
        if (context && typeof context.json === 'function') {
            try {
                const body = await context.json();
                if (typeof body?.error === 'string') return body.error;
            } catch (parseError) {
                console.error('Unable to parse the account function error response:', parseError);
            }
        }
        if (error?.name === 'FunctionsFetchError') {
            return 'Could not reach the admission Edge Function. Deploy admission-accounts and check your network or browser console.';
        }
        return error?.message || 'Account setup failed. Please retry.';
    }

    async function approveAdmission(application, button) {
        const originalLabel = button.textContent;
        button.disabled = true;
        button.textContent = 'Creating account…';
        try {
            const { data, error } = await client.functions.invoke('admission-accounts', {
                body: { action: 'approve', admissionId: String(application.id) }
            });
            if (error) throw new Error(await functionErrorMessage(error));
            if (!data?.ok) throw new Error(data?.error || 'Account setup did not complete.');
            await refresh();
            showMessage($('#dashboard-message'), data.message || 'Student account invitation sent.', 'success');
        } catch (error) {
            console.error(`Admission #${application.id} account setup failed:`, error);
            try {
                await refresh();
            } catch (refreshError) {
                console.error('Could not refresh account status after the failed invitation:', refreshError);
            }
            showMessage($('#dashboard-message'), error.message || 'Account setup failed. Please retry.', 'error');
        } finally {
            button.textContent = originalLabel;
            button.disabled = false;
        }
    }

    function updateConsultation(request, appointment, nextStatus) {
        runAction(document.activeElement, `Consultation #${request.id} updated`, async () => {
            const values = { status: nextStatus };
            if (appointment) {
                const parsed = new Date(appointment);
                if (Number.isNaN(parsed.getTime())) throw new Error('Invalid appointment date.');
                values.appointment_at = parsed.toISOString();
            } else {
                values.appointment_at = null;
            }
            const { error } = await client.from('consultations').update(values).eq('id', request.id);
            if (error) throw error;
        });
    }

    function markContactRead(message) {
        runAction(document.activeElement, `Contact message #${message.id} marked read`, async () => {
            const { error } = await client.from('contacts').update({ status: 'read' }).eq('id', message.id);
            if (error) throw error;
        });
    }

    function setCoursePublished(course) {
        runAction(document.activeElement, `Course "${course.title}" updated`, async () => {
            const { error } = await client.from('courses')
                .update({ is_published: !course.is_published })
                .eq('id', course.id);
            if (error) throw error;
        });
    }

    function archiveCourse(course) {
        if (!window.confirm(`Archive "${course.title}"? It will be hidden from public course lookups but kept for existing applications.`)) return;
        runAction(document.activeElement, `Course "${course.title}" archived`, async () => {
            const { error } = await client.from('courses')
                .update({ is_archived: true, is_published: false })
                .eq('id', course.id);
            if (error) throw error;
        });
    }

    function restoreCourse(course) {
        runAction(document.activeElement, `Course "${course.title}" restored`, async () => {
            const { error } = await client.from('courses')
                .update({ is_archived: false, is_published: true })
                .eq('id', course.id);
            if (error) throw error;
        });
    }

    function editCourse(course) {
        const form = $('#course-form');
        form.elements.id.value = course.id;
        form.elements.title.value = course.title || '';
        form.elements.description.value = course.description || '';
        form.elements.duration.value = course.duration || '';
        form.elements.level.value = course.level || '';
        form.elements.fee.value = course.fee ?? '';
        $('#course-form-heading').textContent = 'Edit course';
        $('#course-cancel').hidden = false;
        form.elements.title.focus();
    }

    function resetCourseForm() {
        const form = $('#course-form');
        form.reset();
        form.elements.id.value = '';
        $('#course-form-heading').textContent = 'Add a course';
        $('#course-cancel').hidden = true;
    }

    let authorized = false;

    async function initialize() {
        user = await getDashboardUser('admin');
        if (!user) return;
        authorized = true;
        const shell = $('#dashboard-shell');
        showDashboard(shell);
        const displayName = user.user_metadata?.display_name || user.user_metadata?.full_name || 'Administrator';
        $('#sidebar-name').textContent = displayName;
        $('#sidebar-email').textContent = user.email || '';
        $('#admin-display-name').value = user.user_metadata?.display_name || user.user_metadata?.full_name || '';
        await refresh();

        $('#student-search').addEventListener('input', renderStudents);
        $('#admin-student-form').addEventListener('submit', event => {
            event.preventDefault();
            const form = event.currentTarget;
            const record = students.find(item => String(item.id) === form.elements.id.value);
            if (!record) return showMessage($('#admin-student-message'), 'Select a student record first.', 'error');
            const patch = {};
            if (form.dataset.nameKey) patch[form.dataset.nameKey] = form.elements.full_name.value.trim();
            else if (form.dataset.firstNameKey && form.dataset.lastNameKey) {
                const parts = form.elements.full_name.value.trim().split(/\s+/);
                patch[form.dataset.firstNameKey] = parts.shift() || '';
                patch[form.dataset.lastNameKey] = parts.join(' ');
            }
            if (form.dataset.phoneKey) patch[form.dataset.phoneKey] = form.elements.phone.value.trim();
            const name = form.elements.full_name.value.trim();
            if (!Object.keys(patch).length || name.length < 2 || name.length > 120) {
                return showMessage($('#admin-student-message'), 'This record has no supported editable fields or the name is too long.', 'error');
            }
            runAction(form.querySelector('button[type="submit"]'), 'Student details saved', async () => {
                const { error } = await client.from('students').update(patch).eq('id', record.id);
                if (error) throw error;
            });
        });

        $('#course-form').addEventListener('submit', event => {
            event.preventDefault();
            const form = event.currentTarget;
            const title = form.elements.title.value.trim();
            if (title.length < 2 || title.length > 160) return showMessage($('#course-message'), 'Enter a course title between 2 and 160 characters.', 'error');
            const description = form.elements.description.value.trim();
            const duration = form.elements.duration.value.trim();
            const level = form.elements.level.value.trim();
            const feeInput = form.elements.fee.value.trim();
            const fee = feeInput ? Number(feeInput) : null;
            if (description.length > 2000 || duration.length > 80 || level.length > 80 ||
                (fee !== null && (!Number.isFinite(fee) || fee < 0 || fee > 999999999))) {
                return showMessage($('#course-message'), 'Check the description, duration, level and non-negative fee.', 'error');
            }
            const id = form.elements.id.value;
            const button = form.querySelector('button[type="submit"]');
            runAction(button, id ? 'Course updated' : 'Course added', async () => {
                const values = {
                    title,
                    description: description || null,
                    duration: duration || null,
                    level: level || null,
                    fee
                };
                const query = id
                    ? client.from('courses').update(values).eq('id', id)
                    : client.from('courses').insert({ ...values, is_published: true, is_archived: false });
                const { error } = await query;
                if (error) throw error;
                resetCourseForm();
            });
        });
        $('#course-cancel').addEventListener('click', resetCourseForm);

        $('#notification-form').addEventListener('submit', event => {
            event.preventDefault();
            const form = event.currentTarget;
            const title = form.elements.title.value.trim();
            const body = form.elements.body.value.trim();
            const target = form.elements.student_id.value.trim();
            if (title.length < 2 || title.length > 160 || !body || body.length > 2000 ||
                (target && (!/^\d+$/.test(target) || Number(target) < 1))) {
                return showMessage($('#notification-message'), 'Check the title, message and optional student ID.', 'error');
            }
            const button = form.querySelector('button[type="submit"]');
            runAction(button, 'Notification published', async () => {
                const { error } = await client.from('student_notifications').insert({
                    title,
                    body,
                    student_id: target ? Number(target) : null,
                    created_by: user.id,
                    is_published: true
                });
                if (error) throw error;
                form.reset();
            });
        });

        $('#admin-profile-form').addEventListener('submit', async event => {
            event.preventDefault();
            const form = event.currentTarget;
            const name = form.elements.display_name.value.trim();
            if (name.length > 120) return showMessage($('#admin-profile-message'), 'Use no more than 120 characters.', 'error');
            const button = form.querySelector('button[type="submit"]');
            button.disabled = true;
            try {
                const { error } = await client.auth.updateUser({ data: { display_name: name } });
                if (error) throw error;
                $('#sidebar-name').textContent = name || 'Administrator';
                showMessage($('#admin-profile-message'), 'Profile updated.', 'success');
            } catch (error) {
                console.error('Admin profile update failed:', error);
                showMessage($('#admin-profile-message'), 'Unable to update the profile. Please try again.', 'error');
            } finally {
                button.disabled = false;
            }
        });

        $('#password-form').addEventListener('submit', async event => {
            event.preventDefault();
            const form = event.currentTarget;
            const password = form.elements.password.value;
            if (password.length < 8 || password.length > 128) return showMessage($('#password-message'), 'Use a password between 8 and 128 characters.', 'error');
            const button = form.querySelector('button[type="submit"]');
            button.disabled = true;
            try {
                const { error } = await client.auth.updateUser({ password });
                if (error) throw error;
                form.reset();
                showMessage($('#password-message'), 'Password updated.', 'success');
            } catch (error) {
                console.error('Admin password update failed:', error);
                showMessage($('#password-message'), 'Unable to update the password. Please try again.', 'error');
            } finally {
                button.disabled = false;
            }
        });
    }

    initialize().catch(error => {
        console.error('Admin dashboard initialization failed:', error);
        if (authorized) {
            showMessage($('#dashboard-message'), 'Dashboard data could not be loaded. Confirm the dashboard SQL has been applied and try again.', 'error');
        } else {
            window.location.replace('admin-login.html');
        }
    });
})();

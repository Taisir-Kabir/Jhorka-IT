import { createClient, type User } from "npm:@supabase/supabase-js@2.118.0";

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
function defaultKeyFromEnvironment(name: string): string {
  const raw = Deno.env.get(name);
  if (!raw) return "";
  try {
    const keys = JSON.parse(raw);
    return typeof keys.default === "string" ? keys.default : "";
  } catch {
    console.error(`Supabase environment variable ${name} is not valid JSON.`);
    return "";
  }
}

const anonKey = defaultKeyFromEnvironment("SUPABASE_PUBLISHABLE_KEYS") ||
  Deno.env.get("SUPABASE_ANON_KEY") || "";
const privilegedKey = defaultKeyFromEnvironment("SUPABASE_SECRET_KEYS") ||
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const inviteRedirectUrl =
  Deno.env.get("STUDENT_SETUP_REDIRECT_URL") ??
  "https://taisir-kabir.github.io/Jhorka-IT/student-login.html?flow=set-password";
const allowLocalRedirects = Deno.env.get("ALLOW_LOCAL_REDIRECTS") === "true";

const corsHeaders = (origin: string | null) => ({
  // CORS is not an authorization boundary; the bearer token and role are checked below.
  "Access-Control-Allow-Origin": origin ?? "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin",
});

class WorkflowError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

const safeErrors: Record<string, string> = {
  invalid_admission_id: "The admission ID is invalid.",
  admission_not_found: "That admission could not be found.",
  admission_not_approvable: "Only pending or previously approved applications can be processed.",
  approval_in_progress: "Account setup is already running for this application. Wait briefly, then refresh.",
  invalid_admission_data: "The application is missing a valid name, email, or contact detail.",
  duplicate_student_records: "Multiple student records match this email. Resolve the duplicate records before retrying.",
  student_identity_mismatch: "The existing student record does not match the application name. Verify the identity before retrying.",
  student_account_already_linked: "The matching student record is already linked to another account. Verify the identity before retrying.",
  existing_admin_account: "This email belongs to an administrator account. Use a different, verified student email.",
  existing_account_role_conflict: "An existing account with another role cannot be converted into a student account.",
  existing_account_unverified_role: "An existing account has no trusted student role and cannot be promoted automatically.",
  auth_directory_unavailable: "Could not safely check existing accounts. Please retry shortly.",
  account_migration_required: "The admission account database migration is missing or not yet available. Ask the administrator to apply it, then retry.",
  invitation_failed: "The invitation could not be sent. Check Supabase Auth email/SMTP settings, then retry.",
  recovery_email_failed: "The student account exists, but its password setup email could not be sent. Check Supabase Auth email/SMTP settings, then retry.",
  profile_link_failed: "The account was created, but the student profile could not be linked. Retry after checking the database migration.",
  setup_in_progress: "Account setup could not be completed. Retry after a short wait.",
  invalid_request: "The request is invalid.",
  unauthorized: "Please sign in again.",
  forbidden: "Only an authorized account can perform this action.",
  server_configuration: "The account service is not configured. Contact the site administrator.",
  account_setup_failed: "Student account setup failed. Check the application details and retry.",
};

const response = (
  body: Record<string, unknown>,
  status: number,
  origin: string | null,
) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(origin),
      "Content-Type": "application/json",
    },
  });

function assertEnvironment() {
  if (!supabaseUrl || !anonKey || !privilegedKey) {
    throw new WorkflowError("server_configuration", safeErrors.server_configuration, 500);
  }
  try {
    const redirect = new URL(inviteRedirectUrl);
    const githubPagesRedirect = redirect.protocol === "https:" &&
      redirect.hostname === "taisir-kabir.github.io";
    const localRedirect = allowLocalRedirects &&
      ["localhost", "127.0.0.1"].includes(redirect.hostname) &&
      ["http:", "https:"].includes(redirect.protocol);
    if (
      (!githubPagesRedirect && !localRedirect) ||
      !redirect.pathname.endsWith("/student-login.html") ||
      redirect.searchParams.get("flow") !== "set-password"
    ) {
      throw new Error("Invalid redirect");
    }
  } catch {
    throw new WorkflowError("server_configuration", safeErrors.server_configuration, 500);
  }
}

function validateAdmissionId(value: unknown): string {
  const id = typeof value === "number" && Number.isSafeInteger(value)
    ? String(value)
    : typeof value === "string"
    ? value
    : "";
  if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) {
    throw new WorkflowError("invalid_admission_id", safeErrors.invalid_admission_id);
  }
  return id;
}

function validateAdmission(admission: Record<string, unknown>) {
  const name = typeof admission.student_name === "string"
    ? admission.student_name.trim()
    : "";
  const email = typeof admission.email === "string"
    ? admission.email.trim().toLowerCase()
    : "";
  const phone = typeof admission.phone === "string" ? admission.phone.trim() : "";
  if (
    name.length < 2 ||
    name.length > 120 ||
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ||
    phone.length > 30
  ) {
    throw new WorkflowError("invalid_admission_data", safeErrors.invalid_admission_data);
  }
  return { name, email, phone };
}

async function findAuthUser(
  adminClient: ReturnType<typeof createClient>,
  email: string,
): Promise<User | null> {
  const matches: User[] = [];
  const perPage = 1000;
  for (let page = 1; page <= 100; page += 1) {
    const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
    if (error) {
      console.error("Auth user lookup failed:", error.message);
      throw new WorkflowError(
        "auth_directory_unavailable",
        safeErrors.auth_directory_unavailable,
        503,
      );
    }
    const users = data.users ?? [];
    matches.push(
      ...users.filter((user) => user.email?.trim().toLowerCase() === email),
    );
    if (matches.length > 1) {
      throw new WorkflowError(
        "existing_account_role_conflict",
        safeErrors.existing_account_role_conflict,
        409,
      );
    }
    if (users.length < perPage) return matches[0] ?? null;
  }
  throw new WorkflowError(
    "auth_directory_unavailable",
    safeErrors.auth_directory_unavailable,
    503,
  );
}

async function activateStudentAccount(
  adminClient: ReturnType<typeof createClient>,
  userId: string,
) {
  const { data: student, error: studentError } = await adminClient
    .from("students")
    .select("id")
    .eq("auth_user_id", userId)
    .maybeSingle();
  if (studentError) throw studentError;
  if (!student) return;

  const { error } = await adminClient
    .from("admissions")
    .update({
      account_status: "active",
      account_status_error: null,
      account_status_updated_at: new Date().toISOString(),
    })
    .eq("student_id", student.id)
    .eq("status", "approved")
    .in("account_status", ["account_created", "invitation_sent"]);
  if (error) throw error;
}

Deno.serve(async (request) => {
  const origin = request.headers.get("origin");
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders(origin) });
  }
  if (request.method !== "POST") {
    return response({ error: safeErrors.invalid_request }, 405, origin);
  }

  let admissionId: string | null = null;
  let claimStarted = false;
  try {
    assertEnvironment();
    const authorization = request.headers.get("authorization") ?? "";
    const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) {
      throw new WorkflowError("unauthorized", safeErrors.unauthorized, 401);
    }

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData.user) {
      throw new WorkflowError("unauthorized", safeErrors.unauthorized, 401);
    }

    let payload: Record<string, unknown>;
    try {
      const parsed = await request.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Invalid payload");
      }
      payload = parsed as Record<string, unknown>;
    } catch {
      throw new WorkflowError("invalid_request", safeErrors.invalid_request);
    }

    const adminClient = createClient(supabaseUrl, privilegedKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    if (payload.action === "activate") {
      if (authData.user.app_metadata?.role !== "student") {
        throw new WorkflowError("forbidden", safeErrors.forbidden, 403);
      }
      await activateStudentAccount(adminClient, authData.user.id);
      return response({ ok: true }, 200, origin);
    }

    if (payload.action !== "approve") {
      throw new WorkflowError("invalid_request", safeErrors.invalid_request);
    }
    if (authData.user.app_metadata?.role !== "admin") {
      throw new WorkflowError("forbidden", safeErrors.forbidden, 403);
    }

    admissionId = validateAdmissionId(payload.admissionId);
    const { data: claimData, error: claimError } = await adminClient.rpc(
      "claim_jhorka_admission_account",
      { p_admission_id: admissionId },
    );
    if (claimError) {
      console.error("Admission account claim failed:", claimError.message);
      if (claimError.code === "PGRST202" || claimError.code === "42883") {
        throw new WorkflowError(
          "account_migration_required",
          safeErrors.account_migration_required,
          503,
        );
      }
      throw new WorkflowError(
        "setup_in_progress",
        safeErrors.setup_in_progress,
        503,
      );
    }
    const claim = claimData as Record<string, unknown>;
    if (claim.result === "not_found") {
      throw new WorkflowError("admission_not_found", safeErrors.admission_not_found, 404);
    }
    if (claim.result === "not_approvable") {
      throw new WorkflowError(
        "admission_not_approvable",
        safeErrors.admission_not_approvable,
        409,
      );
    }
    if (claim.result === "in_progress") {
      throw new WorkflowError(
        "approval_in_progress",
        safeErrors.approval_in_progress,
        409,
      );
    }
    if (claim.result === "already_complete") {
      return response({
        ok: true,
        accountStatus: claim.account_status,
        message: claim.account_status === "active"
          ? "This student account is already active."
          : "The invitation has already been sent; no duplicate email was sent.",
      }, 200, origin);
    }
    if (claim.result !== "claimed") {
      throw new WorkflowError("setup_in_progress", safeErrors.setup_in_progress, 503);
    }
    claimStarted = true;

    const { name, email } = validateAdmission(claim);
    const savedAuthUserId = typeof claim.account_auth_user_id === "string"
      ? claim.account_auth_user_id
      : null;
    let authUser: User | null = null;
    let admissionLinked = false;
    if (savedAuthUserId) {
      const { data, error } = await adminClient.auth.admin.getUserById(savedAuthUserId);
      if (error) {
        console.error("Saved Auth user lookup failed:", error.message);
        throw new WorkflowError(
          "auth_directory_unavailable",
          safeErrors.auth_directory_unavailable,
          503,
        );
      }
      authUser = data.user;
      if (authUser?.email?.trim().toLowerCase() !== email) {
        throw new WorkflowError(
          "existing_account_role_conflict",
          safeErrors.existing_account_role_conflict,
          409,
        );
      }
    } else {
      authUser = await findAuthUser(adminClient, email);
    }

    let isNewAccount = false;
    if (!authUser) {
      const { data, error } = await adminClient.auth.admin.inviteUserByEmail(email, {
        redirectTo: inviteRedirectUrl,
        data: { full_name: name },
      });
      if (error || !data.user) {
        console.error("Supabase invitation failed:", error?.message ?? "No user returned");
        throw new WorkflowError("invitation_failed", safeErrors.invitation_failed, 502);
      }
      authUser = data.user;
      isNewAccount = true;
    } else {
      const role = authUser.app_metadata?.role;
      const admissionIds = authUser.app_metadata?.jhorka_admission_ids;
      admissionLinked = Array.isArray(admissionIds) &&
        admissionIds.includes(admissionId);
      if (role === "admin") {
        throw new WorkflowError("existing_admin_account", safeErrors.existing_admin_account, 409);
      }
      if (role && role !== "student") {
        throw new WorkflowError(
          "existing_account_role_conflict",
          safeErrors.existing_account_role_conflict,
          409,
        );
      }
      if (role !== "student" && savedAuthUserId !== authUser.id && !admissionLinked) {
        throw new WorkflowError(
          "existing_account_unverified_role",
          safeErrors.existing_account_unverified_role,
          409,
        );
      }

      if (role === "student" && !admissionLinked) {
        const { error: recoveryError } = await authClient.auth.resetPasswordForEmail(email, {
          redirectTo: inviteRedirectUrl,
        });
        if (recoveryError) {
          console.error("Student password setup email failed:", recoveryError.message);
          throw new WorkflowError(
            "recovery_email_failed",
            safeErrors.recovery_email_failed,
            502,
          );
        }
      }
    }

    if (
      isNewAccount ||
      (
        authUser.app_metadata?.role !== "student" &&
        (savedAuthUserId === authUser.id || admissionLinked)
      )
    ) {
      const admissionIds = Array.isArray(authUser.app_metadata?.jhorka_admission_ids)
        ? authUser.app_metadata.jhorka_admission_ids.filter(
          (id): id is string => typeof id === "string",
        )
        : [];
      const appMetadata = {
        ...authUser.app_metadata,
        role: "student",
        ...(isNewAccount
          ? { jhorka_admission_ids: [...new Set([...admissionIds, admissionId])] }
          : {}),
      };
      const { data: updatedUser, error: roleError } = await adminClient.auth.admin.updateUserById(
        authUser.id,
        { app_metadata: appMetadata },
      );
      if (roleError || !updatedUser.user) {
        console.error(
          "Student role and admission link could not be saved:",
          roleError?.message ?? "No user returned",
        );
        throw new WorkflowError("account_setup_failed", safeErrors.account_setup_failed, 502);
      }
      authUser = updatedUser.user;
      const updatedAdmissionIds = authUser.app_metadata?.jhorka_admission_ids;
      if (
        authUser.app_metadata?.role !== "student" ||
        (isNewAccount &&
          (!Array.isArray(updatedAdmissionIds) || !updatedAdmissionIds.includes(admissionId)))
      ) {
        console.error("Updated Auth user is missing the expected role or admission link.");
        throw new WorkflowError("account_setup_failed", safeErrors.account_setup_failed, 502);
      }
    }

    const { error: recordError } = await adminClient.rpc(
      "record_jhorka_admission_account_user",
      { p_admission_id: admissionId, p_auth_user_id: authUser.id },
    );
    if (recordError) {
      console.error("Auth user could not be linked to the admission:", recordError.message);
      throw new WorkflowError("profile_link_failed", safeErrors.profile_link_failed, 503);
    }

    const { data: finishData, error: finishError } = await adminClient.rpc(
      "finish_jhorka_admission_account",
      { p_admission_id: admissionId, p_auth_user_id: authUser.id },
    );
    if (finishError) {
      console.error("Student profile linking failed:", finishError.message);
      if (finishError.message.includes("Multiple student records")) {
        throw new WorkflowError(
          "duplicate_student_records",
          safeErrors.duplicate_student_records,
          409,
        );
      }
      if (finishError.message.includes("identity needs manual verification")) {
        throw new WorkflowError(
          "student_identity_mismatch",
          safeErrors.student_identity_mismatch,
          409,
        );
      }
      if (finishError.message.includes("already linked to another account")) {
        throw new WorkflowError(
          "student_account_already_linked",
          safeErrors.student_account_already_linked,
          409,
        );
      }
      throw new WorkflowError("profile_link_failed", safeErrors.profile_link_failed, 503);
    }
    const finished = finishData as Record<string, unknown>;
    if (finished.result !== "completed") {
      throw new WorkflowError("profile_link_failed", safeErrors.profile_link_failed, 503);
    }

    return response({
      ok: true,
      accountStatus: "invitation_sent",
      message: isNewAccount
        ? "Student account created and invitation email sent."
        : admissionLinked
        ? "Previously invited student account linked successfully; no duplicate email was sent."
        : "Existing student account linked and password setup email sent.",
    }, 200, origin);
  } catch (error) {
    const workflowError = error instanceof WorkflowError
      ? error
      : new WorkflowError("account_setup_failed", safeErrors.account_setup_failed, 500);
    if (!(error instanceof WorkflowError)) {
      console.error("Unexpected admission account setup failure:", error);
    }
    if (admissionId && claimStarted) {
      const adminClient = createClient(supabaseUrl, privilegedKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const { error: stateError } = await adminClient.rpc(
        "fail_jhorka_admission_account",
        { p_admission_id: admissionId, p_safe_error: workflowError.code },
      );
      if (stateError) console.error("Could not save account setup failure state:", stateError.message);
    }
    return response({
      error: safeErrors[workflowError.code] ?? safeErrors.account_setup_failed,
      code: workflowError.code,
    }, workflowError.status, origin);
  }
});

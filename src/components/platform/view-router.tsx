"use client"

/**
 * ViewRouter - the SPA's view renderer, extracted from the old
 * `src/app/page.tsx` so it can be shared by:
 *   - the root page (`/`)
 *   - the catch-all bridge page (`src/app/[...gx]/page.tsx`)
 *   - PublicRouteView (real pages that hydrate into the SPA)
 *
 * It reads the current `View` from the Zustand store and renders the
 * matching view. Views are lazy-loaded (dynamic imports) so the browser
 * only downloads the JS for the view being displayed.
 */

import * as React from "react"
import dynamic from "next/dynamic"
import { useAppStore } from "@/store/app-store"
import { withChunkRetry } from "@/lib/view-preloader"
import { HomeView } from "@/views/home"
import { RoleGate, ROLES_ADMIN, ROLES_INSTRUCTOR } from "@/components/platform/role-gate"

/*
 * Role separation - every staff surface is wrapped in RoleGate so a
 * mismatched role sees a branded "access restricted" panel (with a CTA
 * back to their own dashboard) instead of a broken admin page. The API
 * layer still enforces the real permissions (401/403); this is the UX
 * layer of the same policy. Admin = ADMIN/SUPER_ADMIN, instructor
 * tooling = INSTRUCTOR + admins. The batch calendar is shared: its API
 * deliberately allows INSTRUCTOR read access.
 */

/** Skeleton shown while an (un-preloaded) view chunk streams in. */
function ViewLoading() {
  return (
    <div className="min-h-[60vh] flex items-start justify-center pt-16 px-6" aria-hidden>
      <div className="w-full max-w-5xl space-y-4">
        <div className="h-8 w-56 max-w-full rounded-lg bg-muted/50 animate-pulse" />
        <div className="h-4 w-80 max-w-full rounded bg-muted/40 animate-pulse" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 pt-6">
          <div className="h-44 rounded-xl bg-muted/40 animate-pulse" />
          <div className="h-44 rounded-xl bg-muted/40 animate-pulse [animation-delay:120ms]" />
          <div className="h-44 rounded-xl bg-muted/40 animate-pulse [animation-delay:240ms]" />
        </div>
      </div>
    </div>
  )
}

// ── Lazy-loaded views (only loaded when the user navigates to them) ──
const ContactView = dynamic(withChunkRetry(() => import("@/views/contact").then(m => ({ default: m.ContactView }))), { ssr: false, loading: ViewLoading })
const InstitutionsHubView = dynamic(withChunkRetry(() => import("@/views/institutions").then(m => ({ default: m.InstitutionsView }))), { ssr: false, loading: ViewLoading })
const InstitutionsSchoolsView = dynamic(withChunkRetry(() => import("@/views/institutions-schools").then(m => ({ default: m.InstitutionsSchoolsView }))), { ssr: false, loading: ViewLoading })
const InstitutionsCollegesView = dynamic(withChunkRetry(() => import("@/views/institutions-colleges").then(m => ({ default: m.InstitutionsCollegesView }))), { ssr: false, loading: ViewLoading })
const InstitutionsUniversitiesView = dynamic(withChunkRetry(() => import("@/views/institutions-universities").then(m => ({ default: m.InstitutionsUniversitiesView }))), { ssr: false, loading: ViewLoading })
const InstitutionDetailView = dynamic(withChunkRetry(() => import("@/views/institution-detail").then(m => ({ default: m.InstitutionDetailView }))), { ssr: false, loading: ViewLoading })
const OpenSchoolingView = dynamic(withChunkRetry(() => import("@/views/open-schooling").then(m => ({ default: m.OpenSchoolingView }))), { ssr: false, loading: ViewLoading })
const CorporateTrainingView = dynamic(withChunkRetry(() => import("@/views/corporate-training").then(m => ({ default: m.CorporateTrainingView }))), { ssr: false, loading: ViewLoading })
const CyberQuizLandingView = dynamic(withChunkRetry(() => import("@/views/cyber-quiz-landing").then(m => ({ default: m.CyberQuizLandingView }))), { ssr: false, loading: ViewLoading })
const PasswordCheckerView = dynamic(withChunkRetry(() => import("@/views/password-checker").then(m => ({ default: m.PasswordCheckerView }))), { ssr: false, loading: ViewLoading })
const CyberQuizRunnerView = dynamic(withChunkRetry(() => import("@/views/cyber-quiz-runner").then(m => ({ default: m.CyberQuizRunnerView }))), { ssr: false, loading: ViewLoading })
const CyberQuizResultsView = dynamic(withChunkRetry(() => import("@/views/cyber-quiz-results").then(m => ({ default: m.CyberQuizResultsView }))), { ssr: false, loading: ViewLoading })
const CyberQuizCertificateView = dynamic(withChunkRetry(() => import("@/views/cyber-quiz-certificate").then(m => ({ default: m.CyberQuizCertificateView }))), { ssr: false, loading: ViewLoading })
const CyberQuizProgressView = dynamic(withChunkRetry(() => import("@/views/cyber-quiz-progress").then(m => ({ default: m.CyberQuizProgressView }))), { ssr: false, loading: ViewLoading })
const DashboardView = dynamic(withChunkRetry(() => import("@/views/dashboard").then(m => ({ default: m.DashboardView }))), { ssr: false, loading: ViewLoading })
const CourseCatalogView = dynamic(withChunkRetry(() => import("@/views/course-catalog").then(m => ({ default: m.CourseCatalogView }))), { ssr: false, loading: ViewLoading })
const BatchesView = dynamic(withChunkRetry(() => import("@/views/batches").then(m => ({ default: m.BatchesView }))), { ssr: false, loading: ViewLoading })
const BatchDetailView = dynamic(withChunkRetry(() => import("@/views/batch-detail").then(m => ({ default: m.BatchDetailView }))), { ssr: false, loading: ViewLoading })
const ExamsView = dynamic(withChunkRetry(() => import("@/views/exams").then(m => ({ default: m.ExamsView }))), { ssr: false, loading: ViewLoading })
const CredentialsView = dynamic(withChunkRetry(() => import("@/views/credentials").then(m => ({ default: m.CredentialsView }))), { ssr: false, loading: ViewLoading })
const MyCertificatesView = dynamic(withChunkRetry(() => import("@/views/my-certificates").then(m => ({ default: m.MyCertificatesView }))), { ssr: false, loading: ViewLoading })
const VerifyView = dynamic(withChunkRetry(() => import("@/views/verify").then(m => ({ default: m.VerifyView }))), { ssr: false, loading: ViewLoading })
const InvoiceGeneratorView = dynamic(withChunkRetry(() => import("@/views/invoice-generator").then(m => ({ default: m.InvoiceGeneratorView }))), { ssr: false, loading: ViewLoading })
const ProposalMakerView = dynamic(withChunkRetry(() => import("@/views/proposal-maker").then(m => ({ default: m.ProposalMakerView }))), { ssr: false, loading: ViewLoading })
const LeadCrmView = dynamic(withChunkRetry(() => import("@/views/admin-lead-crm").then(m => ({ default: m.LeadCrmView }))), { ssr: false, loading: ViewLoading })
const BatchHubView = dynamic(withChunkRetry(() => import("@/views/admin-batch-hub").then(m => ({ default: m.AdminBatchHubView }))), { ssr: false, loading: ViewLoading })
const HiringView = dynamic(withChunkRetry(() => import("@/views/hiring").then(m => ({ default: m.HiringView }))), { ssr: false, loading: ViewLoading })
const PlacementsView = dynamic(withChunkRetry(() => import("@/views/placements").then(m => ({ default: m.PlacementsView }))), { ssr: false, loading: ViewLoading })
// SPA-navigation target for the Internship Program. The real /internships
// page covers deep links + SEO; this branch covers TAPS from views served
// by the root/bridge pages (home → header mega-menu, PUBLIC_NAV, Hiring
// banner). Without it the URL changed but nothing rendered - the classic
// "page is blank until I refresh" report.
const InternshipsView = dynamic(withChunkRetry(() => import("@/views/internships").then(m => ({ default: m.InternshipsView }))), { ssr: false, loading: ViewLoading })
const AdminHiringView = dynamic(withChunkRetry(() => import("@/views/admin-hiring").then(m => ({ default: m.AdminHiringView }))), { ssr: false, loading: ViewLoading })
const AdminInternshipsView = dynamic(withChunkRetry(() => import("@/views/admin-internships").then(m => ({ default: m.AdminInternshipsView }))), { ssr: false, loading: ViewLoading })
const AdminDirectCertsView = dynamic(withChunkRetry(() => import("@/views/admin-direct-certificates").then(m => ({ default: m.AdminDirectCertsView }))), { ssr: false, loading: ViewLoading })
const BatchCalendarView = dynamic(withChunkRetry(() => import("@/views/admin-batch-calendar").then(m => ({ default: m.BatchCalendarView }))), { ssr: false, loading: ViewLoading })
const StudentProgressView = dynamic(withChunkRetry(() => import("@/views/admin-student-progress").then(m => ({ default: m.StudentProgressView }))), { ssr: false, loading: ViewLoading })
const RevenueAnalyticsView = dynamic(withChunkRetry(() => import("@/views/admin-revenue").then(m => ({ default: m.RevenueAnalyticsView }))), { ssr: false, loading: ViewLoading })
const CertBulkIssuanceView = dynamic(withChunkRetry(() => import("@/views/admin-cert-bulk").then(m => ({ default: m.CertBulkIssuanceView }))), { ssr: false, loading: ViewLoading })
const EmailCampaignView = dynamic(withChunkRetry(() => import("@/views/admin-email-campaign").then(m => ({ default: m.EmailCampaignView }))), { ssr: false, loading: ViewLoading })
const InstructorAssignmentView = dynamic(withChunkRetry(() => import("@/views/admin-instructor-assignment").then(m => ({ default: m.InstructorAssignmentView }))), { ssr: false, loading: ViewLoading })
const AdminTutorsView = dynamic(withChunkRetry(() => import("@/views/admin-tutors").then(m => ({ default: m.AdminTutorsView }))), { ssr: false, loading: ViewLoading })
const AuditLogView = dynamic(withChunkRetry(() => import("@/views/admin-audit-log").then(m => ({ default: m.AuditLogView }))), { ssr: false, loading: ViewLoading })
const PlatformHealthView = dynamic(withChunkRetry(() => import("@/views/admin-platform-health").then(m => ({ default: m.PlatformHealthView }))), { ssr: false, loading: ViewLoading })
const NotificationCenterView = dynamic(withChunkRetry(() => import("@/views/admin-notifications").then(m => ({ default: m.NotificationCenterView }))), { ssr: false, loading: ViewLoading })
const AdminCouponsView = dynamic(withChunkRetry(() => import("@/views/admin-coupons").then(m => ({ default: m.AdminCouponsView }))), { ssr: false, loading: ViewLoading })
const SupportView = dynamic(withChunkRetry(() => import("@/views/support").then(m => ({ default: m.SupportView }))), { ssr: false, loading: ViewLoading })
const InstructorsView = dynamic(withChunkRetry(() => import("@/views/instructors").then(m => ({ default: m.InstructorsView }))), { ssr: false, loading: ViewLoading })
const InstructorDetailView = dynamic(withChunkRetry(() => import("@/views/instructor-detail").then(m => ({ default: m.InstructorDetailView }))), { ssr: false, loading: ViewLoading })
const EventsView = dynamic(withChunkRetry(() => import("@/views/events").then(m => ({ default: m.EventsView }))), { ssr: false, loading: ViewLoading })
const EventDetailView = dynamic(withChunkRetry(() => import("@/views/event-detail").then(m => ({ default: m.EventDetailView }))), { ssr: false, loading: ViewLoading })
const BlogView = dynamic(withChunkRetry(() => import("@/views/blog").then(m => ({ default: m.BlogView }))), { ssr: false, loading: ViewLoading })
const BlogPostView = dynamic(withChunkRetry(() => import("@/views/blog-post").then(m => ({ default: m.BlogPostView }))), { ssr: false, loading: ViewLoading })
const CertLandingView = dynamic(withChunkRetry(() => import("@/views/cert-landing").then(m => ({ default: m.CertLandingView }))), { ssr: false, loading: ViewLoading })
const AdminCoursesView = dynamic(withChunkRetry(() => import("@/views/admin-courses").then(m => ({ default: m.AdminCoursesView }))), { ssr: false, loading: ViewLoading })
const AffiliateView = dynamic(withChunkRetry(() => import("@/views/affiliate").then(m => ({ default: m.AffiliateView }))), { ssr: false, loading: ViewLoading })
const PricingView = dynamic(withChunkRetry(() => import("@/views/pricing").then(m => ({ default: m.PricingView }))), { ssr: false, loading: ViewLoading })
const AdminSeoView = dynamic(withChunkRetry(() => import("@/views/admin-seo").then(m => ({ default: m.AdminSeoView }))), { ssr: false, loading: ViewLoading })
const AdminOpenSchoolingLeadsView = dynamic(withChunkRetry(() => import("@/views/admin-open-schooling-leads").then(m => ({ default: m.AdminOpenSchoolingLeadsView }))), { ssr: false, loading: ViewLoading })
const AdminCorporateLeadsView = dynamic(withChunkRetry(() => import("@/views/admin-corporate-leads").then(m => ({ default: m.AdminCorporateLeadsView }))), { ssr: false, loading: ViewLoading })
const AdminCyberQuizQuestionsView = dynamic(withChunkRetry(() => import("@/views/admin-cyber-quiz-questions").then(m => ({ default: m.AdminCyberQuizQuestionsView }))), { ssr: false, loading: ViewLoading })
const AdminCyberQuizAttemptsView = dynamic(withChunkRetry(() => import("@/views/admin-cyber-quiz-attempts").then(m => ({ default: m.AdminCyberQuizAttemptsView }))), { ssr: false, loading: ViewLoading })
const AdminCyberQuizCertsView = dynamic(withChunkRetry(() => import("@/views/admin-cyber-quiz-certs").then(m => ({ default: m.AdminCyberQuizCertsView }))), { ssr: false, loading: ViewLoading })
const AdminPlatformStatsView = dynamic(withChunkRetry(() => import("@/views/admin-platform-stats").then(m => ({ default: m.AdminPlatformStatsView }))), { ssr: false, loading: ViewLoading })
const AdminSettingsView = dynamic(withChunkRetry(() => import("@/views/admin-settings").then(m => ({ default: m.AdminSettingsView }))), { ssr: false, loading: ViewLoading })
const CourseDetailView = dynamic(withChunkRetry(() => import("@/views/course-detail").then(m => ({ default: m.CourseDetailView }))), { ssr: false, loading: ViewLoading })
const LessonView = dynamic(withChunkRetry(() => import("@/views/lesson-view").then(m => ({ default: m.LessonView }))), { ssr: false, loading: ViewLoading })
const MyLearningView = dynamic(withChunkRetry(() => import("@/views/my-learning").then(m => ({ default: m.MyLearningView }))), { ssr: false, loading: ViewLoading })
const MyNotesView = dynamic(withChunkRetry(() => import("@/views/my-notes").then(m => ({ default: m.MyNotesView }))), { ssr: false, loading: ViewLoading })
const LiveSessionsView = dynamic(withChunkRetry(() => import("@/views/live-sessions").then(m => ({ default: m.LiveSessionsView }))), { ssr: false, loading: ViewLoading })
const LabsView = dynamic(withChunkRetry(() => import("@/views/labs").then(m => ({ default: m.LabsView }))), { ssr: false, loading: ViewLoading })
const LabDetailView = dynamic(withChunkRetry(() => import("@/views/lab-detail").then(m => ({ default: m.LabDetailView }))), { ssr: false, loading: ViewLoading })
const CertificatesView = dynamic(withChunkRetry(() => import("@/views/certificates").then(m => ({ default: m.CertificatesView }))), { ssr: false, loading: ViewLoading })
const AchievementsView = dynamic(withChunkRetry(() => import("@/views/achievements").then(m => ({ default: m.AchievementsView }))), { ssr: false, loading: ViewLoading })
const LeaderboardView = dynamic(withChunkRetry(() => import("@/views/leaderboard").then(m => ({ default: m.LeaderboardView }))), { ssr: false, loading: ViewLoading })
const InstructorDashboardView = dynamic(withChunkRetry(() => import("@/views/instructor-dashboard").then(m => ({ default: m.InstructorDashboardView }))), { ssr: false, loading: ViewLoading })
const SchoolDashboardView = dynamic(withChunkRetry(() => import("@/views/school-dashboard").then(m => ({ default: m.SchoolDashboardView }))), { ssr: false, loading: ViewLoading })
const AdminDashboardView = dynamic(withChunkRetry(() => import("@/views/admin-dashboard").then(m => ({ default: m.AdminDashboardView }))), { ssr: false, loading: ViewLoading })
const CommunityView = dynamic(withChunkRetry(() => import("@/views/community").then(m => ({ default: m.CommunityView }))), { ssr: false, loading: ViewLoading })
const ProfileView = dynamic(withChunkRetry(() => import("@/views/profile").then(m => ({ default: m.ProfileView }))), { ssr: false, loading: ViewLoading })
const AssignmentsView = dynamic(withChunkRetry(() => import("@/views/assignments").then(m => ({ default: m.AssignmentsView }))), { ssr: false, loading: ViewLoading })
const MessagingView = dynamic(withChunkRetry(() => import("@/views/messaging").then(m => ({ default: m.MessagingView }))), { ssr: false, loading: ViewLoading })
const StudyGroupsView = dynamic(withChunkRetry(() => import("@/views/study-groups").then(m => ({ default: m.StudyGroupsView }))), { ssr: false, loading: ViewLoading })
const OfficeHoursView = dynamic(withChunkRetry(() => import("@/views/office-hours").then(m => ({ default: m.OfficeHoursView }))), { ssr: false, loading: ViewLoading })
const BookSessionView = dynamic(withChunkRetry(() => import("@/views/book-session").then(m => ({ default: m.BookSessionView }))), { ssr: false, loading: ViewLoading })
const AIAssistantView = dynamic(withChunkRetry(() => import("@/views/ai-assistant").then(m => ({ default: m.AIAssistantView }))), { ssr: false, loading: ViewLoading })
const ThreatFeedView = dynamic(withChunkRetry(() => import("@/views/threat-feed").then(m => ({ default: m.ThreatFeedView }))), { ssr: false, loading: ViewLoading })
const CodeReviewView = dynamic(withChunkRetry(() => import("@/views/code-review").then(m => ({ default: m.CodeReviewView }))), { ssr: false, loading: ViewLoading })
const CareerPlannerView = dynamic(withChunkRetry(() => import("@/views/career-planner").then(m => ({ default: m.CareerPlannerView }))), { ssr: false, loading: ViewLoading })
const JobBoardView = dynamic(withChunkRetry(() => import("@/views/job-board").then(m => ({ default: m.JobBoardView }))), { ssr: false, loading: ViewLoading })
const ParentPortalView = dynamic(withChunkRetry(() => import("@/views/parent-portal").then(m => ({ default: m.ParentPortalView }))), { ssr: false, loading: ViewLoading })
const CMSDashboardView = dynamic(withChunkRetry(() => import("@/views/cms-dashboard").then(m => ({ default: m.CMSDashboardView }))), { ssr: false, loading: ViewLoading })
const MockInterviewView = dynamic(withChunkRetry(() => import("@/views/mock-interview").then(m => ({ default: m.MockInterviewView }))), { ssr: false, loading: ViewLoading })
const ResumeBuilderView = dynamic(withChunkRetry(() => import("@/views/resume-builder").then(m => ({ default: m.ResumeBuilderView }))), { ssr: false, loading: ViewLoading })
const CTFPlatformView = dynamic(withChunkRetry(() => import("@/views/ctf-platform").then(m => ({ default: m.CTFPlatformView }))), { ssr: false, loading: ViewLoading })
const WeeklyChallengesView = dynamic(withChunkRetry(() => import("@/views/weekly-challenges").then(m => ({ default: m.WeeklyChallengesView }))), { ssr: false, loading: ViewLoading })
const TeamMissionsView = dynamic(withChunkRetry(() => import("@/views/team-missions").then(m => ({ default: m.TeamMissionsView }))), { ssr: false, loading: ViewLoading })
const LearningAnalyticsView = dynamic(withChunkRetry(() => import("@/views/learning-analytics").then(m => ({ default: m.LearningAnalyticsView }))), { ssr: false, loading: ViewLoading })
const SkillAssessmentsView = dynamic(withChunkRetry(() => import("@/views/skill-assessments").then(m => ({ default: m.SkillAssessmentsView }))), { ssr: false, loading: ViewLoading })
const PrerequisitesVisualizerView = dynamic(withChunkRetry(() => import("@/views/prerequisites-visualizer").then(m => ({ default: m.PrerequisitesVisualizerView }))), { ssr: false, loading: ViewLoading })
const LabSnapshotsView = dynamic(withChunkRetry(() => import("@/views/lab-snapshots").then(m => ({ default: m.LabSnapshotsView }))), { ssr: false, loading: ViewLoading })
const BugBountyView = dynamic(withChunkRetry(() => import("@/views/bug-bounty").then(m => ({ default: m.BugBountyView }))), { ssr: false, loading: ViewLoading })
const CourseStudioView = dynamic(withChunkRetry(() => import("@/views/course-studio").then(m => ({ default: m.CourseStudioView }))), { ssr: false, loading: ViewLoading })
const ExamDetailView = dynamic(withChunkRetry(() => import("@/views/exam-detail").then(m => ({ default: m.ExamDetailView }))), { ssr: false, loading: ViewLoading })
const SkillTreeView = dynamic(withChunkRetry(() => import("@/views/skill-tree").then(m => ({ default: m.SkillTreeView }))), { ssr: false, loading: ViewLoading })
const CyberRangeView = dynamic(withChunkRetry(() => import("@/views/cyber-range").then(m => ({ default: m.CyberRangeView }))), { ssr: false, loading: ViewLoading })
const LearningPathsView = dynamic(withChunkRetry(() => import("@/views/learning-paths").then(m => ({ default: m.LearningPathsView }))), { ssr: false, loading: ViewLoading })
const LegalPageView = dynamic(withChunkRetry(() => import("@/views/legal").then(m => ({ default: m.LegalPage }))), { ssr: false, loading: ViewLoading })

/** Render the current store view. Exported so shells can embed it. */
export function ViewRouter() {
  const { view } = useAppStore()
  // key forces remount + fade-in on navigation
  return (
    <div key={JSON.stringify(view)} className="page-transition">
      {view.name === "home" && <HomeView />}
      {view.name === "contact" && <ContactView />}
      {/* "institutions" = CMS-driven hub linking to the three product pages */}
      {view.name === "institutions" && <InstitutionsHubView />}
      {view.name === "institutions-schools" && <InstitutionsSchoolsView />}
      {view.name === "institutions-colleges" && <InstitutionsCollegesView />}
      {view.name === "institutions-universities" && <InstitutionsUniversitiesView />}
      {view.name === "institutions-open-schooling" && <OpenSchoolingView />}
      {/* Partner profile pages - REQUIRED here (not only in PublicRouteView)
          because direct loads of /institutions/<slug> arrive via the
          catch-all bridge → AppRoot → ViewRouter. Without this case the
          page renders an empty main on refresh / shared links. */}
      {view.name === "institution-detail" && "slug" in view && <InstitutionDetailView slug={view.slug} />}
      {view.name === "corporate-training" && <CorporateTrainingView />}
      {view.name === "password-checker" && <PasswordCheckerView />}
      {view.name === "cyber-quiz" && <CyberQuizLandingView />}
      {view.name === "cyber-quiz-runner" && "difficulty" in view && <CyberQuizRunnerView />}
      {view.name === "cyber-quiz-results" && "attemptId" in view && <CyberQuizResultsView />}
      {view.name === "cyber-quiz-certificate" && "credentialId" in view && <CyberQuizCertificateView />}
      {view.name === "cyber-quiz-progress" && "credentialId" in view && <CyberQuizProgressView />}
      {view.name === "dashboard" && <DashboardView />}
      {view.name === "catalog" && <CourseCatalogView />}
      {view.name === "batches" && <BatchesView />}
      {view.name === "batch-detail" && "batchSlug" in view && <BatchDetailView slug={view.batchSlug} />}
      {view.name === "exams" && <ExamsView />}
      {view.name === "credentials" && <CredentialsView />}
      {view.name === "verify" && <VerifyView />}
      {view.name === "legal" && "pageType" in view && <LegalPageView pageType={view.pageType} />}
      {view.name === "invoice-generator" && <RoleGate allow={ROLES_ADMIN} area="Invoice Generator"><InvoiceGeneratorView /></RoleGate>}
      {view.name === "proposal-maker" && <RoleGate allow={ROLES_ADMIN} area="Proposal Maker"><ProposalMakerView /></RoleGate>}
      {view.name === "admin-lead-crm" && <RoleGate allow={ROLES_ADMIN} area="Lead CRM"><LeadCrmView /></RoleGate>}
      {view.name === "admin-batch-hub" && <RoleGate allow={ROLES_ADMIN} area="Batch Leads Hub"><BatchHubView initialBatchId={view.batchId} /></RoleGate>}
      {view.name === "hiring" && <HiringView />}
      {view.name === "placements" && <PlacementsView />}
      {view.name === "internships" && <InternshipsView />}
      {view.name === "admin-hiring" && <RoleGate allow={ROLES_ADMIN} area="Hiring & Jobs"><AdminHiringView /></RoleGate>}
      {view.name === "admin-internships" && <RoleGate allow={ROLES_ADMIN} area="Internships"><AdminInternshipsView /></RoleGate>}
      {view.name === "admin-direct-certs" && <RoleGate allow={ROLES_ADMIN} area="Direct Certificates"><AdminDirectCertsView /></RoleGate>}
      {view.name === "admin-batch-calendar" && <RoleGate allow={ROLES_INSTRUCTOR} area="Batch Calendar"><BatchCalendarView /></RoleGate>}
      {view.name === "admin-student-progress" && <RoleGate allow={ROLES_ADMIN} area="Student Progress"><StudentProgressView /></RoleGate>}
      {view.name === "admin-revenue" && <RoleGate allow={ROLES_ADMIN} area="Revenue Analytics"><RevenueAnalyticsView /></RoleGate>}
      {view.name === "admin-cert-bulk" && <RoleGate allow={ROLES_ADMIN} area="Bulk Certificates"><CertBulkIssuanceView /></RoleGate>}
      {view.name === "admin-email-campaign" && <RoleGate allow={ROLES_ADMIN} area="Email Campaigns"><EmailCampaignView /></RoleGate>}
      {view.name === "admin-instructor-assignment" && <RoleGate allow={ROLES_ADMIN} area="Instructor Assignment"><InstructorAssignmentView /></RoleGate>}
      {view.name === "admin-tutors" && <RoleGate allow={ROLES_ADMIN} area="Tutors"><AdminTutorsView /></RoleGate>}
      {view.name === "admin-audit-log" && <RoleGate allow={ROLES_ADMIN} area="Audit Logs"><AuditLogView /></RoleGate>}
      {view.name === "admin-platform-health" && <RoleGate allow={ROLES_ADMIN} area="Platform Health"><PlatformHealthView /></RoleGate>}
      {view.name === "admin-notifications" && <RoleGate allow={ROLES_ADMIN} area="Notification Center"><NotificationCenterView /></RoleGate>}
      {view.name === "admin-coupons" && <RoleGate allow={ROLES_ADMIN} area="Coupons"><AdminCouponsView /></RoleGate>}
      {view.name === "support" && <SupportView />}
      {view.name === "instructors" && <InstructorsView />}
      {view.name === "instructor-detail" && <InstructorDetailView />}
      {view.name === "events" && <EventsView />}
      {view.name === "event-detail" && <EventDetailView />}
      {view.name === "blog" && <BlogView />}
      {view.name === "blog-post" && "slug" in view && <BlogPostView slug={view.slug} />}
      {view.name === "cert-landing" && "certSlug" in view && <CertLandingView certSlug={view.certSlug} />}
      {view.name === "admin-courses" && <RoleGate allow={ROLES_ADMIN} area="Course Management"><AdminCoursesView /></RoleGate>}
      {view.name === "affiliate" && <AffiliateView />}
      {view.name === "pricing" && <PricingView />}
      {view.name === "admin-seo" && <RoleGate allow={ROLES_ADMIN} area="SEO Optimization"><AdminSeoView /></RoleGate>}
      {view.name === "admin-open-schooling-leads" && <RoleGate allow={ROLES_ADMIN} area="Open Schooling Leads"><AdminOpenSchoolingLeadsView /></RoleGate>}
      {view.name === "admin-corporate-leads" && <RoleGate allow={ROLES_ADMIN} area="Corporate Training Leads"><AdminCorporateLeadsView /></RoleGate>}
      {view.name === "admin-cyber-quiz-questions" && <RoleGate allow={ROLES_ADMIN} area="Quiz Questions"><AdminCyberQuizQuestionsView /></RoleGate>}
      {view.name === "admin-cyber-quiz-attempts" && <RoleGate allow={ROLES_ADMIN} area="Quiz Attempts"><AdminCyberQuizAttemptsView /></RoleGate>}
      {view.name === "admin-cyber-quiz-certs" && <RoleGate allow={ROLES_ADMIN} area="Quiz Certificates"><AdminCyberQuizCertsView /></RoleGate>}
      {view.name === "admin-platform-stats" && <RoleGate allow={ROLES_ADMIN} area="Platform Stats"><AdminPlatformStatsView /></RoleGate>}
      {view.name === "admin-settings" && <RoleGate allow={ROLES_ADMIN} area="Platform Settings"><AdminSettingsView /></RoleGate>}
      {view.name === "course" && <CourseDetailView />}
      {view.name === "lesson" && <LessonView />}
      {view.name === "learning" && <MyLearningView />}
      {view.name === "notes" && <MyNotesView />}
      {view.name === "live" && <LiveSessionsView />}
      {view.name === "labs" && <LabsView />}
      {view.name === "lab" && <LabDetailView />}
      {view.name === "certificates" && <CertificatesView />}
      {view.name === "my-certificates" && <MyCertificatesView />}
      {view.name === "achievements" && <AchievementsView />}
      {view.name === "leaderboard" && <LeaderboardView />}
      {view.name === "instructor" && <RoleGate allow={ROLES_INSTRUCTOR} area="Instructor Dashboard"><InstructorDashboardView /></RoleGate>}
      {view.name === "school" && <SchoolDashboardView />}
      {view.name === "admin" && <RoleGate allow={ROLES_ADMIN} area="Admin Console"><AdminDashboardView /></RoleGate>}
      {view.name === "community" && <CommunityView />}
      {view.name === "profile" && <ProfileView />}
      {view.name === "assignments" && <AssignmentsView />}
      {view.name === "messaging" && <MessagingView />}
      {view.name === "study-groups" && <StudyGroupsView />}
      {view.name === "office-hours" && <OfficeHoursView />}
      {view.name === "book-session" && <BookSessionView />}
      {/* New feature views */}
      {view.name === "ai-assistant" && <AIAssistantView />}
      {view.name === "threat-feed" && <ThreatFeedView />}
      {view.name === "code-review" && <CodeReviewView />}
      {view.name === "career-planner" && <CareerPlannerView />}
      {view.name === "job-board" && <JobBoardView />}
      {view.name === "mock-interview" && <MockInterviewView />}
      {view.name === "resume-builder" && <ResumeBuilderView />}
      {view.name === "ctf-platform" && <CTFPlatformView />}
      {view.name === "weekly-challenges" && <WeeklyChallengesView />}
      {view.name === "team-missions" && <TeamMissionsView />}
      {view.name === "learning-analytics" && <LearningAnalyticsView />}
      {view.name === "skill-assessments" && <SkillAssessmentsView />}
      {view.name === "prerequisites-visualizer" && <PrerequisitesVisualizerView />}
      {view.name === "lab-snapshots" && <LabSnapshotsView />}
      {view.name === "cyber-range" && <CyberRangeView />}
      {view.name === "learning-paths" && <LearningPathsView />}
      {view.name === "skill-tree" && <SkillTreeView />}
      {view.name === "bug-bounty" && <BugBountyView />}
      {view.name === "parent-portal" && <ParentPortalView />}
      {view.name === "course-studio" && <RoleGate allow={ROLES_INSTRUCTOR} area="Course Studio"><CourseStudioView /></RoleGate>}
      {view.name === "cms" && <RoleGate allow={ROLES_ADMIN} area="Content Studio CMS"><CMSDashboardView /></RoleGate>}
      {/* Exam platform */}
      {view.name === "exam-detail" && <ExamDetailView />}
    </div>
  )
}

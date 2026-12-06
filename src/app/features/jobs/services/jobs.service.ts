import { HttpClient, HttpParams } from "@angular/common/http";
import { inject, Injectable } from "@angular/core";
import { map, Observable, of, switchMap } from "rxjs";
import { environment } from "../../../../environments/environment";

/**
 * Individual job item in the job listing
 */
export interface JobListItem {
  id: string;
  jobName: string;
  workflow: string;
  tool: string;
  status: string;
  submittedAt: string;
  score: number | null;
  finalDesignCount?: number | null;
}

/**
 * Paginated response for job listing
 */
export interface JobListResponse {
  jobs: JobListItem[];
  total: number;
  limit: number;
  offset: number;
}

/**
 * Query parameters for job listing
 */
export interface JobListQueryParams {
  search?: string;
  status?: string[];
  limit?: number;
  offset?: number;
  sortBy?: "submitted" | "score";
  sortOrder?: "asc" | "desc";
}

export interface CancelJobResponse {
  message: string;
  runId: string;
  status: string;
}

export interface DeleteJobResponse {
  runId: string;
  deleted: boolean;
  cancelledBeforeDelete: boolean;
  message: string;
}

export interface BulkDeleteJobsResponse {
  deleted: string[];
  failed: Record<string, string>;
}

/**
 * Failed jobs are shown as "In progress" in the UI, so the "In progress"
 * filter has to ask the backend for both.
 */
function toDisplayStatus(status: string): string {
  return status === "Failed" ? "In progress" : status;
}

function toBackendStatusFilter(statuses: string[]): string[] {
  return statuses.includes("In progress") && !statuses.includes("Failed")
    ? [...statuses, "Failed"]
    : statuses;
}

/**
 * Service for fetching workflow jobs from the backend API
 */
@Injectable({
  providedIn: "root",
})
export class JobsService {
  private readonly jobsUrl = `${environment.apiBaseUrl}/api/jobs`;
  private http = inject(HttpClient);

  /**
   * Fetch paginated list of jobs with optional search and filters
   * @param params Query parameters for filtering and pagination
   * @returns Observable of JobListResponse
   */
  listJobs(params?: JobListQueryParams): Observable<JobListResponse> {
    let httpParams = new HttpParams();

    if (params) {
      if (params.search) {
        httpParams = httpParams.set("search", params.search);
      }
      if (params.status && params.status.length > 0) {
        toBackendStatusFilter(params.status).forEach((s) => {
          httpParams = httpParams.append("status", s);
        });
      }
      if (params.limit !== undefined) {
        httpParams = httpParams.set("limit", params.limit.toString());
      }
      if (params.offset !== undefined) {
        httpParams = httpParams.set("offset", params.offset.toString());
      }
      if (params.sortBy) {
        httpParams = httpParams.set("sort_by", params.sortBy);
      }
      if (params.sortOrder) {
        httpParams = httpParams.set("sort_order", params.sortOrder);
      }
    }

    return this.http
      .get<JobListResponse>(this.jobsUrl, { params: httpParams })
      .pipe(
        map((response) => ({
          ...response,
          jobs: response.jobs.map((job) => ({
            ...job,
            status: toDisplayStatus(job.status),
          })),
        }))
      );
  }

  /**
   * Fetch a single job by its run id.
   *
   * Use the listing so queued jobs without a Seqera run ID can also be
   * opened from a direct link.
   * @param runId The job run id
   * @returns Observable of the matching JobListItem, or null if not found
   */
  getJob(runId: string): Observable<JobListItem | null> {
    const findPage = (offset: number): Observable<JobListItem | null> =>
      this.listJobs({ limit: 200, offset }).pipe(
        switchMap(({ jobs, total }) => {
          const job = jobs.find((item) => item.id === runId);
          if (job) return of(this.normalizeJob(job));
          const nextOffset = offset + jobs.length;
          return jobs.length && nextOffset < total
            ? findPage(nextOffset)
            : of(null);
        })
      );
    return findPage(0);
  }

  /**
   * Normalize a raw job payload, accounting for snake_case API field aliases.
   */
  normalizeJob(job: JobListItem): JobListItem {
    const rawJob = job as JobListItem & {
      final_design_count?: number | null;
      workflow_name?: string | null;
    };
    return {
      ...job,
      finalDesignCount:
        rawJob.finalDesignCount ?? rawJob.final_design_count ?? null,
      workflow: rawJob.workflow ?? rawJob.workflow_name ?? "",
    };
  }

  cancelJob(runId: string): Observable<CancelJobResponse> {
    return this.http.post<CancelJobResponse>(
      `${this.jobsUrl}/${encodeURIComponent(runId)}/cancel`,
      {}
    );
  }

  deleteJob(runId: string): Observable<DeleteJobResponse> {
    return this.http.delete<DeleteJobResponse>(
      `${this.jobsUrl}/${encodeURIComponent(runId)}`
    );
  }

  bulkDeleteJobs(runIds: string[]): Observable<BulkDeleteJobsResponse> {
    return this.http.post<BulkDeleteJobsResponse>(
      `${this.jobsUrl}/bulk-delete`,
      { runIds }
    );
  }
}

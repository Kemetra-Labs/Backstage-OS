// BACK-183 (DIFF-03) owner-only governance reads. Database mode only, read-only. The global AuthGuard requires a live
// session; WorkspaceGuard requires the EXISTING `audit.read` capability (owner only, BACK-56). No new capability, no new
// auth path. Refusals are 404 like every other route (M05-D05-B). Reading these routes is not itself an evidence read
// and is not logged: they return who read which record and how, never a record's content.
import { Controller, Get, Inject, NotFoundException, Req, UseGuards } from '@nestjs/common';
import { RequireCapability, WorkspaceGuard, type WorkspaceRequest } from '../auth/workspace.guard';
import { ACCESS_LOG_LIMIT, GovernanceRepository } from './governance.repository';

export const GOVERNANCE_REPOSITORY = Symbol('KAWALYS_GOVERNANCE_REPOSITORY');

function principalOf(req: WorkspaceRequest) {
  // Set by WorkspaceGuard; its absence is a wiring error, never a pass.
  if (!req.workspace) throw new NotFoundException();
  return req.workspace;
}

@Controller('governance')
@UseGuards(WorkspaceGuard)
export class GovernanceController {
  constructor(@Inject(GOVERNANCE_REPOSITORY) private readonly repo: GovernanceRepository) {}

  /** The newest evidence reads the caller can see now. `capped`: more visible entries exist. No total. */
  @Get('access-log')
  @RequireCapability('audit.read')
  async accessLog(@Req() req: WorkspaceRequest) {
    const p = principalOf(req);
    const { entries, capped } = await this.repo.accessLog(p.workspaceId, p.userId);
    return { entries, limit: ACCESS_LOG_LIMIT, capped };
  }

  /**
   * What Kawalys can read for the caller, generated from configuration: the capabilities the role matrix gives the
   * caller (src/auth/capabilities.ts), and each source grant with its approval (KAWALYS_APPROVED_SOURCES) and latest read.
   */
  @Get('read-scope')
  @RequireCapability('audit.read')
  async readScope(@Req() req: WorkspaceRequest) {
    const p = principalOf(req);
    const { sources, capped } = await this.repo.readScope(p.workspaceId, p.userId);
    return { capabilities: [...p.capabilities], sources, capped };
  }
}

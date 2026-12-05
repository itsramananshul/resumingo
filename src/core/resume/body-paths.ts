import type { ResumeBody, ResumeBullet } from '../../shared/types'

export interface LocatedBullet extends ResumeBullet {
  where: string
}

export function bodyBullets(body: ResumeBody): LocatedBullet[] {
  const located = (bullets: ResumeBullet[], owner: string): LocatedBullet[] =>
    bullets.map((bullet, index) => ({ ...bullet, where: owner + '.bullets[' + index + ']' }))
  return [
    ...located(body.education.bullets, 'education'),
    ...body.experience.flatMap((entry, index) => located(entry.bullets, 'experience[' + index + ']')),
    ...body.projects.flatMap((entry, index) => located(entry.bullets, 'projects[' + index + ']'))
  ]
}

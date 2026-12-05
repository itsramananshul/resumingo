import type { Handlers } from './types'
import type { MainServices } from '../services'

export function runHandlers(services: MainServices): Pick<Handlers, Extract<keyof Handlers, `runs:${string}`>> {
  return {
    'runs:list': () => services.current.runs.list(),
    'runs:get': ({ id }) => services.current.runs.get(id),
    'runs:create': ({ jobDescription, applyUrl, options }) => services.current.runs.create(jobDescription, applyUrl, options),
    'runs:answerStrategy': ({ id, answers }) => services.current.runs.answerStrategy(id, answers),
    'runs:answerGaps': ({ id, keywords }) => services.current.runs.answerGaps(id, keywords),
    'runs:tailor': ({ id }) => services.current.runs.tailor(id),
    'runs:pause': ({ id }) => services.current.runs.pause(id),
    'runs:finish': ({ id }) => services.current.runs.finish(id),
    'runs:resume': ({ id }) => services.current.runs.resume(id),
    'runs:cancel': ({ id }) => services.current.runs.cancel(id),
    'runs:delete': ({ id }) => services.current.runs.delete(id),
    'runs:directive': ({ id, text }) => services.current.runs.directive(id, text),
    'runs:pickVersion': ({ id, index }) => services.current.runs.pickVersion(id, index),
    'runs:pin': ({ id, path, pinned }) => services.current.runs.pin(id, path, pinned),
    'runs:setRequirement': ({ id, kind, choice, value }) => services.current.runs.setRequirement(id, kind, choice, value),
    'runs:acceptLayout': ({ id }) => services.current.runs.acceptLayout(id),
    'runs:setGraduationOverride': ({ id, ...option }) => services.current.runs.setGraduationOverride(id, option),
    'runs:editBullet': ({ id, path, text, facts }) => services.current.runs.editBullet(id, path, text, facts),
    'runs:rerunStep': ({ id, step }) => services.current.runs.rerunStep(id, step),
    'runs:diff': ({ id }) => services.current.runs.diff(id),
    'runs:readText': ({ id, file }) => services.current.runs.readText(id, file),
    'runs:pdfPath': ({ id, variant }) => services.current.runs.pdfPath(id, variant),
    'runs:ats': async ({ id, which }) => {
      const state = await services.current.runs.get(id)
      return (which === 'baseline' ? state.baselineAts : state.finalAts) ?? null
    },
    'runs:exportTo': ({ id, dest }) => services.current.runs.exportTo(id, dest)
  }
}

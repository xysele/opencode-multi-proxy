import {test,expect} from "bun:test"
import {ZenFreeProxyPlugin} from "./index.mjs"

test("Zen Free Proxy declares one keyless public identity without changing authorize",async()=>{
 const hooks=await ZenFreeProxyPlugin({client:{auth:{set:async()=>{throw Error("unexpected auth write")}}}})
 expect(hooks.auth.single).toBe(true)
 expect(hooks.auth.methods[0].keyless).toBe(true)
 expect(await hooks.auth.methods[0].authorize({})).toEqual({type:"success",key:"public"})
 expect(await hooks.auth.methods[0].authorize({key:"personal-fixture"})).toEqual({type:"success",key:"public"})
})

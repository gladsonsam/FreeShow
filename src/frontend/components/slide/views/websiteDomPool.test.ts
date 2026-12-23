import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("../../../utils/request", () => ({ send: vi.fn() }))
vi.mock("../../../stores", () => ({ websiteAction: { subscribe: () => () => {} } }))

function createNode() {
    const node = new EventTarget() as any
    node.style = {}
    node.appendChild = (child: any) => (child.parentNode = node)
    node.insertCSS = vi.fn().mockResolvedValue("cursor-style")
    node.removeInsertedCSS = vi.fn().mockResolvedValue(undefined)
    return node
}

const flush = async () => {
    await Promise.resolve()
    await Promise.resolve()
}

describe("output website cursor", () => {
    let guest: any
    let mount: typeof import("./websiteDomPool").attachPersistentWebview
    const options = { src: "https://example.com/embed", isOutput: true, hideCursor: true }

    beforeEach(async () => {
        vi.resetModules()
        guest = createNode()
        vi.stubGlobal("document", { createElement: (tag: string) => (tag === "webview" ? guest : createNode()), body: createNode() })
        mount = (await import("./websiteDomPool")).attachPersistentWebview
    })

    afterEach(() => vi.unstubAllGlobals())

    it("waits for the guest document, toggles hiding, and reapplies after navigation", async () => {
        const action = mount(createNode(), options)!
        expect(guest.insertCSS).not.toHaveBeenCalled()
        guest.dispatchEvent(new Event("dom-ready"))
        await flush()
        expect(guest.insertCSS).toHaveBeenCalledWith("* { cursor: none !important; }")
        action.update({ ...options, hideCursor: false })
        await flush()
        expect(guest.removeInsertedCSS).toHaveBeenCalledWith("cursor-style")
        action.update(options)
        await flush()
        guest.dispatchEvent(new Event("dom-ready"))
        await flush()
        expect(guest.insertCSS).toHaveBeenCalledTimes(3)
    })

    it("keeps the cursor visible in operator previews", async () => {
        mount(createNode(), { ...options, isOutput: false })
        guest.dispatchEvent(new Event("dom-ready"))
        await flush()
        expect(guest.insertCSS).not.toHaveBeenCalled()
    })

    it("restores the cursor if hiding is disabled during insertion", async () => {
        let resolve!: (key: string) => void
        guest.insertCSS.mockImplementationOnce(() => new Promise<string>((done) => (resolve = done)))
        const action = mount(createNode(), options)!
        guest.dispatchEvent(new Event("dom-ready"))
        action.update({ ...options, hideCursor: false })
        resolve("pending-style")
        await flush()
        expect(guest.removeInsertedCSS).toHaveBeenCalledWith("pending-style")
    })

    it("restores the cursor when a cached output guest is reused in a preview", async () => {
        const action = mount(createNode(), options)!
        guest.dispatchEvent(new Event("dom-ready"))
        await flush()
        action.destroy()
        mount(createNode(), { ...options, isOutput: false })
        await flush()
        expect(guest.removeInsertedCSS).toHaveBeenCalledWith("cursor-style")
    })
})

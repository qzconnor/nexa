<script lang="ts">
import type { VNode } from 'vue'
import { cloneVNode, Comment, computed, defineComponent, Fragment, h, nextTick, ref, shallowRef, type SlotsType } from 'vue'
import { ContextMenu, ContextMenuContent } from '@/components/ui/context-menu'

/** The element in a slot's content: slots come wrapped in fragments, with comments for what a `v-if` left out. */
function elementOf(nodes: VNode[] | undefined): VNode | null {
  for (const node of nodes ?? []) {
    if (node.type === Comment) continue
    if (node.type !== Fragment) return node
    const inner = Array.isArray(node.children) ? elementOf(node.children as VNode[]) : null
    if (inner) return inner
  }
  return null
}

/**
 * A right-click menu for things there are hundreds of (the messages and steps of a chat): the element in
 * the default slot, and the menu (slot `menu`, its entries) made with the first right-click on it. With
 * `<ContextMenu>` around each, its closed menu alone was sixteen components, more than half of
 * what opening a chat had to make. Behaves as that one otherwise. The focus doesn't go back
 * when it closes, as the entries move it.
 */
export default defineComponent({
  name: 'LazyContextMenu',
  props: {
    /** No menu: a right-click gets the one of the window. */
    disabled: Boolean,
    contentClass: { type: String, default: '' },
  },
  /** The right-click itself, while its event still runs (`currentTarget`): what it was on. */
  emits: { rightclick: (_event: MouseEvent) => true },
  slots: Object as SlotsType<{ default: () => VNode[]; menu: () => VNode[] }>,
  setup(props, { slots, emit }) {
    const used = ref(false)
    const open = ref(false)
    const point = shallowRef({ x: 0, y: 0 })
    /** The menu stands where the click was, not at the element. */
    const reference = computed(() => {
      const { x, y } = point.value
      const at = { x, y, left: x, right: x, top: y, bottom: y, width: 0, height: 0 }
      return { getBoundingClientRect: () => at }
    })

    async function onContextmenu(event: MouseEvent): Promise<void> {
      if (props.disabled) return
      emit('rightclick', event)
      // An element inside with a menu of its own takes the click (as reka's triggers find out).
      await nextTick()
      if (event.defaultPrevented) return
      event.preventDefault()
      point.value = { x: event.clientX, y: event.clientY }
      used.value = true
      open.value = true
    }

    return () => {
      const element = elementOf(slots.default?.())
      return [
        // Pointer events stay on while the open menu takes them from the rest of the window: a right-click
        // elsewhere on the element moves the menu there.
        element && cloneVNode(element, { onContextmenu, class: 'select-none', style: { pointerEvents: 'auto' } }),
        used.value
          ? h(ContextMenu, { open: open.value, 'onUpdate:open': (value: boolean) => (open.value = value) }, () =>
              h(
                ContextMenuContent,
                { reference: reference.value, class: props.contentClass, onCloseAutoFocus: (event: Event) => event.preventDefault() },
                () => slots.menu?.(),
              ),
            )
          : null,
      ]
    }
  },
})
</script>

package pl.jakubokruszek.flipwatcher.geckopoc
import org.junit.Assert.*
import org.junit.Test
class DesktopReadBudgetTest {
    @Test fun slowReloadLeavesDeliveryTimeInsideTheSameHardWindow(){
        assertEquals(37000,DesktopReadBudget.readMs(45000,true))
        assertEquals(45000,DesktopReadBudget.readMs(45000,false))
        assertEquals(0,DesktopReadBudget.readMs(7900,true))
        assertEquals(1,DesktopReadBudget.readMs(8001,true))
    }
}

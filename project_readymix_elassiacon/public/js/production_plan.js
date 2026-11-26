// Client Script for Production Plan
frappe.ui.form.on("Production Plan", {
    refresh: function(frm) {
        // Only show button if plan is submitted and has items
        if (frm.doc.docstatus === 1 && frm.doc.po_items && frm.doc.po_items.length > 0) {
            frm.add_custom_button(__("Create Work Orders"), function() {
                show_work_order_dialog(frm);
            }).addClass("btn-primary");
        }
    }
});

function show_work_order_dialog(frm) {
    let dialog = new frappe.ui.Dialog({
        title: __("Create Work Orders"),
        fields: [
            {
                label: __("Work Order Type"),
                fieldname: "work_order_type",
                fieldtype: "Select",
                options: ["Concrete Mixing", "Special Mix"],
                default: "Concrete Mixing",
                reqd: 1
            },
            {
                label: __("Start Date"),
                fieldname: "planned_start_date",
                fieldtype: "Datetime",
                default: frappe.datetime.add_days(frm.doc.planned_start_date, 0),
                reqd: 1
            },
            {
                label: __("Batch Size (m³)"),
                fieldname: "batch_size",
                fieldtype: "Float",
                description: __("Leave blank for full quantity"),
                default: ""
            }
        ],
        primary_action_label: __("Create"),
        primary_action: function(values) {
            create_work_orders(frm, values);
            dialog.hide();
        }
    });
    
    dialog.show();
}

function create_work_orders(frm, values) {
    let work_orders = [];
    let promises = [];
    
    // Loop through each item in production plan
    frm.doc.po_items.forEach(function(item) {
        let qty = values.batch_size ? 
            Math.min(item.planned_qty, values.batch_size) : 
            item.planned_qty;
        
        let batches = values.batch_size ? 
            Math.ceil(item.planned_qty / values.batch_size) : 
            1;
        
        for (let i = 0; i < batches; i++) {
            let batch_qty = (i === batches - 1) ? 
                (item.planned_qty - (i * qty)) : 
                qty;
            
            promises.push(
                frappe.call({
                    method: "frappe.client.insert",
                    args: {
                        doc: {
                            doctype: "Work Order",
                            custom_c_production_plan: frm.doc.name,
                            production_item: item.item_code,
                            bom_no: item.bom_no,
                            qty: batch_qty,
                            company: frm.doc.company,
                            planned_start_date: values.planned_start_date,
                            custom_work_order_type: values.work_order_type,
                            wip_warehouse: "WIP - Batching Plant - SEC",
                            fg_warehouse: "Finished Goods - SEC",
                            // Custom fields
                            custom_trip_cycle: frm.doc.custom_trip_cycle_p || "",
                            expected_delivery_date: item.planned_start_date
                        }
                    },
                    callback: function(r) {
                        if (r.message) {
                            work_orders.push(r.message.name);
                        }
                    }
                })
            );
        }
    });
    
    // Show results after all creations
    Promise.all(promises).then(function() {
        let msg = __("Created {0} Work Orders", [work_orders.length]);
        if (work_orders.length > 0) {
            msg += ":<br><br>" + work_orders.join("<br>");
        }
        
        frappe.msgprint({
            title: __("Success"),
            indicator: "green",
            message: msg
        });
        
        frm.reload_doc();
    });
}
